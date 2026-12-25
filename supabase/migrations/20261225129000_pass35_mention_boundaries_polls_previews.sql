-- Pass 35: Unicode mention boundaries, poll mention encode/notify/strip,
-- and notification previews that hide unseen user names.

CREATE OR REPLACE FUNCTION private.strip_default_ignorables(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_text, '');
  v_out text := '';
  v_cp integer;
  i integer;
  n integer;
BEGIN
  n := char_length(v);
  FOR i IN 1..n LOOP
    v_cp := ascii(substr(v, i, 1));
    IF v_cp = 173
       OR v_cp = 847
       OR (v_cp BETWEEN 1536 AND 1541)
       OR v_cp = 1564
       OR v_cp = 1757
       OR v_cp = 1807
       OR (v_cp BETWEEN 6155 AND 6159)
       OR v_cp IN (2192, 2193)
       OR v_cp = 2274
       OR v_cp = 4447
       OR v_cp = 4448
       OR (v_cp BETWEEN 6068 AND 6069)
       OR v_cp = 6158
       OR (v_cp BETWEEN 8203 AND 8207)
       OR (v_cp BETWEEN 8234 AND 8238)
       OR (v_cp BETWEEN 8288 AND 8303)
       OR v_cp = 12644
       OR (v_cp BETWEEN 65024 AND 65039)
       OR v_cp = 65279
       OR v_cp = 65440
       OR (v_cp BETWEEN 65520 AND 65531)
       OR v_cp IN (69821, 69837)
       OR (v_cp BETWEEN 78896 AND 78911)
       OR (v_cp BETWEEN 113824 AND 113827)
       OR (v_cp BETWEEN 119155 AND 119162)
       OR (v_cp BETWEEN 917504 AND 917631)
       OR (v_cp BETWEEN 917760 AND 917999)
       OR (v_cp BETWEEN 917632 AND 921599)
    THEN
      CONTINUE;
    END IF;
    v_out := v_out || substr(v, i, 1);
  END LOOP;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.strip_default_ignorables(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.mention_char_is_word(p_ch text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT COALESCE(p_ch, '') <> ''
    AND (
      p_ch ~ '^[[:alnum:]_]$'
      OR private.strip_default_ignorables(p_ch) = ''
    );
$function$;

REVOKE ALL ON FUNCTION private.mention_char_is_word(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.strip_broadcast_mentions_chunk(p_chunk text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_chunk, '');
  v_out text := '';
  i integer := 1;
  n integer;
  v_ch text;
  v_prev text;
  v_next text;
  v_rest text;
  v_word text;
BEGIN
  v := regexp_replace(v, '<@&[0-9a-fA-F-]{36}>', '', 'g');
  n := char_length(v);
  WHILE i <= n LOOP
    v_ch := substr(v, i, 1);
    IF v_ch = '@' THEN
      v_rest := substr(v, i + 1);
      IF v_rest ~* '^everyone' THEN
        v_word := 'everyone';
      ELSIF v_rest ~* '^here' THEN
        v_word := 'here';
      ELSE
        v_word := NULL;
      END IF;
      IF v_word IS NOT NULL THEN
        v_prev := CASE WHEN i = 1 THEN '' ELSE substr(v, i - 1, 1) END;
        v_next := substr(v, i + 1 + char_length(v_word), 1);
        IF NOT private.mention_char_is_word(v_prev)
           AND NOT private.mention_char_is_word(v_next) THEN
          i := i + 1 + char_length(v_word);
          CONTINUE;
        END IF;
      END IF;
    END IF;
    v_out := v_out || v_ch;
    i := i + 1;
  END LOOP;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.strip_broadcast_mentions_chunk(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.strip_unauthorized_mentions_outside_code(p_content text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_rest text := coalesce(p_content, '');
  v_out text := '';
  v_fence integer;
  v_tick integer;
  v_close integer;
  v_chunk text;
BEGIN
  WHILE v_rest <> '' LOOP
    v_fence := position('```' in v_rest);
    v_tick := position('`' in v_rest);
    IF v_fence = 0 AND v_tick = 0 THEN
      v_out := v_out || private.strip_broadcast_mentions_chunk(v_rest);
      EXIT;
    END IF;

    IF v_fence > 0 AND (v_tick = 0 OR v_fence <= v_tick) THEN
      v_chunk := substr(v_rest, 1, v_fence - 1);
      v_out := v_out || private.strip_broadcast_mentions_chunk(v_chunk);
      v_rest := substr(v_rest, v_fence);
      v_close := position('```' in substr(v_rest, 4));
      IF v_close = 0 THEN
        v_out := v_out || v_rest;
        EXIT;
      END IF;
      v_out := v_out || substr(v_rest, 1, v_close + 5);
      v_rest := substr(v_rest, v_close + 6);
      CONTINUE;
    END IF;

    v_chunk := substr(v_rest, 1, v_tick - 1);
    v_out := v_out || private.strip_broadcast_mentions_chunk(v_chunk);
    v_rest := substr(v_rest, v_tick);
    v_close := position('`' in substr(v_rest, 2));
    IF v_close = 0 THEN
      v_out := v_out || v_rest;
      EXIT;
    END IF;
    v_out := v_out || substr(v_rest, 1, v_close + 1);
    v_rest := substr(v_rest, v_close + 2);
  END LOOP;
  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION private.strip_poll_unauthorized_mentions(p_poll jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_opts jsonb := '[]'::jsonb;
  v_elem jsonb;
BEGIN
  IF p_poll IS NULL OR jsonb_typeof(p_poll) <> 'object' THEN
    RETURN p_poll;
  END IF;
  IF jsonb_typeof(p_poll -> 'question') = 'string' THEN
    p_poll := jsonb_set(
      p_poll,
      '{question}',
      to_jsonb(private.strip_unauthorized_mentions_outside_code(p_poll ->> 'question'))
    );
  END IF;
  IF jsonb_typeof(p_poll -> 'options') = 'array' THEN
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_poll -> 'options')
    LOOP
      IF jsonb_typeof(v_elem) = 'string' THEN
        v_opts := v_opts || to_jsonb(
          private.strip_unauthorized_mentions_outside_code(v_elem #>> '{}')
        );
      ELSE
        v_opts := v_opts || v_elem;
      END IF;
    END LOOP;
    p_poll := jsonb_set(p_poll, '{options}', v_opts);
  END IF;
  RETURN p_poll;
END;
$function$;

REVOKE ALL ON FUNCTION private.strip_poll_unauthorized_mentions(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.strip_unauthorized_channel_mentions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.channel_id IS NULL OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF COALESCE(NEW.forwarded_from IS NOT NULL, false) THEN
    RETURN NEW;
  END IF;
  IF private.has_channel_permission_for(NEW.user_id, NEW.channel_id, 'MENTION_EVERYONE') THEN
    RETURN NEW;
  END IF;
  NEW.content := private.strip_unauthorized_mentions_outside_code(NEW.content);
  IF NEW.message_kind = 'poll' THEN
    NEW.poll := private.strip_poll_unauthorized_mentions(NEW.poll);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_strip_unauthorized_channel_mentions ON public.messages;
CREATE TRIGGER trg_strip_unauthorized_channel_mentions
  BEFORE INSERT OR UPDATE OF content, poll
  ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION private.strip_unauthorized_channel_mentions();

CREATE OR REPLACE FUNCTION private.recipient_can_see_mention_user(
  p_recipient_id uuid,
  p_user_id uuid,
  p_server_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT p_recipient_id IS NOT NULL
    AND p_user_id IS NOT NULL
    AND (
      p_recipient_id = p_user_id
      OR (
        NOT public.are_users_blocked(p_recipient_id, p_user_id)
        AND NOT EXISTS (
          SELECT 1
          FROM public.ignored_users iu
          WHERE iu.ignorer_id = p_recipient_id
            AND iu.ignored_id = p_user_id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.blocked_users bu
          WHERE bu.blocker_id = p_user_id
            AND bu.blocked_id = p_recipient_id
        )
        AND (
          p_server_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.server_id = p_server_id
              AND sm.user_id = p_user_id
          )
        )
      )
    );
$function$;

REVOKE ALL ON FUNCTION private.recipient_can_see_mention_user(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.notification_preview_body(
  p_content text,
  p_server_id uuid DEFAULT NULL,
  p_recipient_id uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v text := COALESCE(p_content, '');
  rec record;
  v_label text;
  v_channel_id uuid;
  v_role_server uuid;
BEGIN
  v := regexp_replace(v, '\|\|.*?\|\|', 'Spoiler', 'g');
  v := regexp_replace(
    v,
    '<a?:([A-Za-z0-9_]+):[0-9a-fA-F-]{36}>',
    ':\1:',
    'g'
  );

  FOR rec IN
    SELECT DISTINCT (m)[1] AS id
    FROM regexp_matches(v, '<@([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    v_label := NULL;
    IF private.recipient_can_see_mention_user(
      p_recipient_id,
      rec.id::uuid,
      p_server_id
    ) THEN
      SELECT p.username INTO v_label
      FROM public.profiles p
      WHERE p.id = rec.id::uuid;
    END IF;
    v := replace(v, '<@' || rec.id || '>', '@' || COALESCE(v_label, 'unknown'));
  END LOOP;

  FOR rec IN
    SELECT DISTINCT (m)[1] AS id
    FROM regexp_matches(v, '<@&([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    v_label := NULL;
    SELECT r.name, r.server_id INTO v_label, v_role_server
    FROM public.roles r
    WHERE r.id = rec.id::uuid
      AND (p_server_id IS NULL OR r.server_id = p_server_id);
    IF v_label IS NOT NULL
       AND p_recipient_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.server_members sm
         WHERE sm.server_id = v_role_server
           AND sm.user_id = p_recipient_id
       ) THEN
      v_label := NULL;
    END IF;
    v := replace(v, '<@&' || rec.id || '>', '@' || COALESCE(v_label, 'unknown-role'));
  END LOOP;

  FOR rec IN
    SELECT DISTINCT (m)[1] AS id
    FROM regexp_matches(v, '<#([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    v_label := NULL;
    v_channel_id := rec.id::uuid;
    IF p_recipient_id IS NULL
       OR private.has_channel_permission_for(p_recipient_id, v_channel_id, 'VIEW_CHANNEL') THEN
      SELECT c.name INTO v_label
      FROM public.channels c
      WHERE c.id = v_channel_id
        AND (p_server_id IS NULL OR c.server_id = p_server_id);
    END IF;
    v := replace(v, '<#' || rec.id || '>', '#' || COALESCE(v_label, 'unknown-channel'));
  END LOOP;

  v := regexp_replace(v, '<(https?://[^>\s]+)>', '\1', 'gi');
  v := regexp_replace(v, '<[^>]+>', '', 'g');
  RETURN left(v, 160);
END;
$function$;

REVOKE ALL ON FUNCTION private.notification_preview_body(text, uuid, uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.poll_mention_scan_text(p_poll jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT trim(both ' ' FROM concat_ws(
    ' ',
    CASE
      WHEN jsonb_typeof(p_poll -> 'question') = 'string' THEN p_poll ->> 'question'
      ELSE NULL
    END,
    (
      SELECT string_agg(elem #>> '{}', ' ')
      FROM jsonb_array_elements(COALESCE(p_poll -> 'options', '[]'::jsonb)) AS elem
      WHERE jsonb_typeof(elem) = 'string'
    )
  ));
$function$;

REVOKE ALL ON FUNCTION private.poll_mention_scan_text(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_message_mentions(
  p_message_id uuid,
  p_channel_id uuid,
  p_author_id uuid,
  p_content text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_server_id uuid;
  v_server_name text;
  v_channel_name text;
  v_author text;
  v_thread_id uuid;
  v_stored text;
  v_msg_channel uuid;
  v_msg_author uuid;
  v_msg_created timestamptz;
  v_msg_edited timestamptz;
  v_msg_kind text;
  v_msg_poll jsonb;
  v_scan text;
  mention_user uuid;
  mention_role uuid;
  target record;
  v_link text;
  v_body text;
  v_title text;
  v_meta jsonb;
  v_can_mention_everyone boolean;
  v_everyone boolean;
  v_here boolean;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  SELECT m.content, m.thread_id, m.channel_id, m.user_id, m.created_at, m.edited_at,
         m.message_kind, m.poll
  INTO v_stored, v_thread_id, v_msg_channel, v_msg_author, v_msg_created, v_msg_edited,
       v_msg_kind, v_msg_poll
  FROM public.messages m
  WHERE m.id = p_message_id;

  IF v_stored IS NULL OR v_msg_author IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'message not found';
  END IF;
  IF v_msg_channel IS DISTINCT FROM p_channel_id THEN
    RAISE EXCEPTION 'channel mismatch';
  END IF;
  IF v_msg_created IS NULL THEN
    RETURN;
  END IF;
  IF v_msg_created < now() - interval '2 minutes'
     AND (v_msg_edited IS NULL OR v_msg_edited < now() - interval '2 minutes') THEN
    RETURN;
  END IF;
  p_content := v_stored;
  IF v_msg_kind = 'poll' AND v_msg_poll IS NOT NULL THEN
    p_content := COALESCE(NULLIF(private.poll_mention_scan_text(v_msg_poll), ''), v_stored);
  END IF;
  v_scan := private.strip_default_ignorables(
    private.without_markdown_code(p_content)
  );

  IF NOT private.has_channel_permission_for(p_author_id, p_channel_id, 'VIEW_CHANNEL')
     OR NOT private.has_channel_permission_for(p_author_id, p_channel_id, 'SEND_MESSAGES') THEN
    RAISE EXCEPTION 'missing channel permission';
  END IF;

  IF private.member_is_timed_out(
    (SELECT c.server_id FROM public.channels c WHERE c.id = p_channel_id),
    p_author_id
  ) THEN
    RAISE EXCEPTION 'timed out';
  END IF;

  v_can_mention_everyone := private.has_channel_permission_for(
    p_author_id, p_channel_id, 'MENTION_EVERYONE'
  );

  SELECT c.server_id, c.name, s.name
    INTO v_server_id, v_channel_name, v_server_name
  FROM public.channels c
  JOIN public.servers s ON s.id = c.server_id
  WHERE c.id = p_channel_id;
  IF v_server_id IS NULL THEN RETURN; END IF;

  SELECT username INTO v_author FROM public.profiles WHERE id = p_author_id;
  v_link := '/messenger/channels/' || v_server_id::text || '/' || p_channel_id::text
    || '?msg=' || p_message_id::text;
  IF v_thread_id IS NOT NULL THEN
    v_link := v_link || '&thread=' || v_thread_id::text;
  END IF;
  v_title := 'You were mentioned in #' || COALESCE(v_channel_name, 'channel') || ' · ' || COALESCE(v_server_name, 'Server');
  v_meta := jsonb_build_object(
    'message_id', p_message_id,
    'channel_id', p_channel_id,
    'server_id', v_server_id,
    'actor_id', p_author_id,
    'actor_name', v_author,
    'channel_name', v_channel_name,
    'server_name', v_server_name
  );
  IF v_thread_id IS NOT NULL THEN
    v_meta := v_meta || jsonb_build_object('thread_id', v_thread_id);
  END IF;

  FOR mention_user IN
    SELECT DISTINCT (m)[1]::uuid
    FROM regexp_matches(v_scan, '<@(?!&)([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    IF mention_user = p_author_id THEN CONTINUE; END IF;
    IF public.are_users_blocked(p_author_id, mention_user) THEN CONTINUE; END IF;
    IF private.recipient_ignores_author(mention_user, p_author_id) THEN CONTINUE; END IF;
    IF NOT private.has_channel_permission_for(mention_user, p_channel_id, 'VIEW_CHANNEL') THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.server_members sm
      WHERE sm.server_id = v_server_id AND sm.user_id = mention_user
    ) AND NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = mention_user
        AND n.type = 'mention'
        AND n.meta->>'message_id' = p_message_id::text
    ) THEN
      v_body := private.notification_preview_body(p_content, v_server_id, mention_user);
      INSERT INTO public.notifications (user_id, type, title, body, link, meta)
      VALUES (mention_user, 'mention', v_title, v_body, v_link, v_meta);
    END IF;
  END LOOP;

  IF v_can_mention_everyone THEN
    FOR mention_role IN
      SELECT DISTINCT (m)[1]::uuid
      FROM regexp_matches(v_scan, '<@&([0-9a-fA-F-]{36})>', 'g') AS m
    LOOP
      FOR target IN
        SELECT DISTINCT mr.user_id AS id
        FROM public.member_roles mr
        WHERE mr.server_id = v_server_id
          AND mr.role_id = mention_role
          AND mr.user_id <> p_author_id
      LOOP
        IF public.are_users_blocked(p_author_id, target.id) THEN CONTINUE; END IF;
        IF private.recipient_ignores_author(target.id, p_author_id) THEN CONTINUE; END IF;
        IF NOT private.has_channel_permission_for(target.id, p_channel_id, 'VIEW_CHANNEL') THEN
          CONTINUE;
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.user_id = target.id
            AND n.type = 'mention'
            AND n.meta->>'message_id' = p_message_id::text
        ) THEN
          CONTINUE;
        END IF;
        v_body := private.notification_preview_body(p_content, v_server_id, target.id);
        INSERT INTO public.notifications (user_id, type, title, body, link, meta)
        VALUES (
          target.id,
          'mention',
          v_title,
          v_body,
          v_link,
          v_meta || jsonb_build_object('role_mention', true)
        );
      END LOOP;
    END LOOP;

    v_everyone := v_scan ~* '(^|[^[:alnum:]_])@everyone([^[:alnum:]_]|$)';
    v_here := v_scan ~* '(^|[^[:alnum:]_])@here([^[:alnum:]_]|$)';
    IF v_everyone OR v_here THEN
      FOR target IN
        SELECT sm.user_id AS id
        FROM public.server_members sm
        JOIN public.profiles p ON p.id = sm.user_id
        WHERE sm.server_id = v_server_id
          AND sm.user_id <> p_author_id
          AND (
            v_everyone
            OR (
              COALESCE(p.manual_status, '') <> 'offline'
              AND COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
              AND p.last_seen_at IS NOT NULL
              AND p.last_seen_at > now() - interval '2 minutes'
            )
          )
      LOOP
        IF public.are_users_blocked(p_author_id, target.id) THEN CONTINUE; END IF;
        IF private.recipient_ignores_author(target.id, p_author_id) THEN CONTINUE; END IF;
        IF NOT private.has_channel_permission_for(target.id, p_channel_id, 'VIEW_CHANNEL') THEN
          CONTINUE;
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.user_id = target.id
            AND n.type = 'mention'
            AND n.meta->>'message_id' = p_message_id::text
        ) THEN
          CONTINUE;
        END IF;
        v_body := private.notification_preview_body(p_content, v_server_id, target.id);
        INSERT INTO public.notifications (user_id, type, title, body, link, meta)
        VALUES (
          target.id,
          'mention',
          v_title,
          v_body,
          v_link,
          v_meta || jsonb_build_object('everyone', v_everyone, 'here', v_here AND NOT v_everyone)
        );
      END LOOP;
    END IF;
  END IF;
END;
$function$;
