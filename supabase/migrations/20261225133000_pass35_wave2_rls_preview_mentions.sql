-- Pass 35 wave 2: remaining RLS, preview, ban, poll, and mention holes.

CREATE OR REPLACE FUNCTION private.enforce_channel_manage_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides_changed boolean;
  v_settings_changed boolean;
  v_category_sync boolean := false;
  v_inherit_rewrite boolean := false;
  v_cat_overrides jsonb;
BEGIN
  IF v_uid IS NULL OR current_setting('app.category_materialize', true) = '1' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.category_id IS NULL
     AND OLD.category_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.channel_categories cat WHERE cat.id = OLD.category_id
     ) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.permissions_synced, false) AND NEW.category_id IS NOT NULL THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
        INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id
        AND cat.server_id = NEW.server_id;
      IF COALESCE(NEW.permission_overrides, '{}'::jsonb)
         IS NOT DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb) THEN
        RETURN NEW;
      END IF;
    END IF;
    IF COALESCE(NEW.permission_overrides, '{}'::jsonb) IS DISTINCT FROM '{}'::jsonb
       AND NOT private.has_server_permission(NEW.server_id, 'MANAGE_ROLES') THEN
      RAISE EXCEPTION 'Missing Manage Permissions for this channel';
    END IF;
    RETURN NEW;
  END IF;

  v_overrides_changed :=
    NEW.permission_overrides IS DISTINCT FROM OLD.permission_overrides
    OR NEW.permissions_synced IS DISTINCT FROM OLD.permissions_synced;
  v_settings_changed :=
    NEW.name IS DISTINCT FROM OLD.name
    OR NEW.topic IS DISTINCT FROM OLD.topic
    OR NEW.slowmode_seconds IS DISTINCT FROM OLD.slowmode_seconds
    OR NEW.nsfw IS DISTINCT FROM OLD.nsfw
    OR NEW.category_id IS DISTINCT FROM OLD.category_id
    OR NEW.position IS DISTINCT FROM OLD.position
    OR NEW.type IS DISTINCT FROM OLD.type;

  IF v_overrides_changed
     AND COALESCE(NEW.permissions_synced, false)
     AND NEW.category_id IS NOT NULL THEN
    SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id;
    v_category_sync :=
      COALESCE(NEW.permission_overrides, '{}'::jsonb)
      IS NOT DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb);
  END IF;

  -- Leaving a synced category materializes the old map. That inherit rewrite
  -- is a Manage Channels action, not a manual overwrite edit.
  IF v_overrides_changed
     AND COALESCE(OLD.permissions_synced, false)
     AND NOT COALESCE(NEW.permissions_synced, false)
     AND OLD.category_id IS DISTINCT FROM NEW.category_id THEN
    v_inherit_rewrite := true;
  END IF;

  IF v_overrides_changed
     AND NOT v_category_sync
     AND NOT v_inherit_rewrite
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_ROLES') THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
  END IF;
  IF (v_settings_changed OR v_category_sync OR v_inherit_rewrite)
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_CHANNELS') THEN
    RAISE EXCEPTION 'Missing Manage Channel permission for this channel';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.keep_placed_channel_creator_view()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- Match/Reset materialize copies the category map and must stay synced.
  IF current_setting('app.category_materialize', true) = '1' THEN
    RETURN NEW;
  END IF;
  IF private.view_allowed_from_channel_row(
    NEW.server_id,
    NEW.category_id,
    NEW.permissions_synced,
    NEW.permission_overrides
  ) THEN
    RETURN NEW;
  END IF;
  IF NOT private.has_server_permission(NEW.server_id, 'MANAGE_CHANNELS')
     AND NOT EXISTS (
       SELECT 1 FROM public.servers s
       WHERE s.id = NEW.server_id AND s.owner_id = v_uid
     ) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.servers s
       WHERE s.id = NEW.server_id AND s.owner_id = v_uid
     )
     AND NOT private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
     AND NOT private.has_server_permission(NEW.server_id, 'MANAGE_ROLES')
  THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
  END IF;

  v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);
  IF COALESCE(NEW.permissions_synced, false) AND NEW.category_id IS NOT NULL THEN
    SELECT COALESCE(cat.permission_overrides, v_overrides)
      INTO v_overrides
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id;
  END IF;
  v_overrides := jsonb_set(
    COALESCE(v_overrides, '{}'::jsonb),
    ARRAY['user:' || v_uid::text, 'VIEW_CHANNEL'],
    'true'::jsonb,
    true
  );
  NEW.permission_overrides := v_overrides;
  NEW.permissions_synced := false;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_ban_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos integer;
  v_target_pos integer;
  v_reactivating boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.expires_at IS NOT NULL AND NEW.expires_at <= now() THEN
    RAISE EXCEPTION 'Ban expiry must be in the future';
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.banned_by IS NULL
     AND OLD.banned_by IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.banned_by) THEN
    NEW.banned_by_position := OLD.banned_by_position;
    NEW.banned_by_is_owner := OLD.banned_by_is_owner;
    RETURN NEW;
  END IF;

  IF NEW.user_id = v_uid THEN
    RAISE EXCEPTION 'Cannot ban yourself';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot ban the server owner';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    IF TG_OP = 'UPDATE' AND OLD.banned_by IS NOT NULL
       AND NOT (
         OLD.expires_at IS NOT NULL AND OLD.expires_at <= now()
         AND (NEW.expires_at IS NULL OR NEW.expires_at > now())
       ) THEN
      NEW.banned_by := OLD.banned_by;
      NEW.banned_by_position := OLD.banned_by_position;
      NEW.banned_by_is_owner := OLD.banned_by_is_owner;
    ELSIF NEW.banned_by IS NULL OR TG_OP = 'INSERT' OR (
      TG_OP = 'UPDATE'
      AND OLD.expires_at IS NOT NULL AND OLD.expires_at <= now()
      AND (NEW.expires_at IS NULL OR NEW.expires_at > now())
    ) THEN
      NEW.banned_by := v_uid;
      NEW.banned_by_position := private.member_top_role_position(NEW.server_id, v_uid);
      NEW.banned_by_is_owner := true;
    ELSE
      NEW.banned_by_position := COALESCE(
        NEW.banned_by_position,
        private.member_top_role_position(NEW.server_id, NEW.banned_by)
      );
      NEW.banned_by_is_owner := true;
    END IF;
    RETURN NEW;
  END IF;

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot ban members';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'BAN_MEMBERS')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Ban Members permission';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_reactivating :=
      (OLD.expires_at IS NOT NULL AND OLD.expires_at <= now())
      AND (NEW.expires_at IS NULL OR NEW.expires_at > now());
    IF NOT v_reactivating THEN
      PERFORM private.assert_can_modify_ban(
        NEW.server_id,
        OLD.banned_by,
        'update',
        OLD.banned_by_position,
        OLD.banned_by_is_owner
      );
      NEW.banned_by := COALESCE(OLD.banned_by, v_uid);
      NEW.banned_by_position := OLD.banned_by_position;
      NEW.banned_by_is_owner := OLD.banned_by_is_owner;
      RETURN NEW;
    END IF;
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot ban a member at or above your highest role';
  END IF;

  -- Reactivation is a new ban by the current actor.
  NEW.banned_by := v_uid;
  NEW.banned_by_position := v_actor_pos;
  NEW.banned_by_is_owner := false;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.reveal_dm_conversation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_group boolean;
BEGIN
  SELECT COALESCE(c.is_group, false) INTO v_group
  FROM public.dm_conversations c
  WHERE c.id = NEW.conversation_id;

  UPDATE public.dm_participants p
    SET hidden = false
  WHERE p.conversation_id = NEW.conversation_id
    AND p.hidden = true
    AND p.user_id IS DISTINCT FROM NEW.user_id
    AND NOT private.users_are_blocked(p.user_id, NEW.user_id)
    AND (
      COALESCE(v_group, false)
      OR NOT private.users_are_ignored(p.user_id, NEW.user_id)
    );
  UPDATE public.dm_participants p
    SET hidden = false
  WHERE p.conversation_id = NEW.conversation_id
    AND p.hidden = true
    AND p.user_id = NEW.user_id;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.hold_preview_code(p_content text, OUT held text[], OUT masked text)
 RETURNS record
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_content, '');
  v_out text := '';
  v_fence integer;
  v_tick integer;
  v_close integer;
  v_token text;
BEGIN
  held := '{}';
  WHILE v <> '' LOOP
    v_fence := position('```' in v);
    v_tick := position('`' in v);
    IF v_fence = 0 AND v_tick = 0 THEN
      v_out := v_out || v;
      EXIT;
    END IF;
    IF v_fence > 0 AND (v_tick = 0 OR v_fence <= v_tick) THEN
      v_out := v_out || substr(v, 1, v_fence - 1);
      v := substr(v, v_fence);
      v_close := position('```' in substr(v, 4));
      IF v_close = 0 THEN
        -- Unclosed fences are not code. Leave the rest so spoilers still redact.
        v_out := v_out || v;
        EXIT;
      END IF;
      held := held || substr(v, 1, v_close + 5);
      v_token := chr(30) || 'HOLD' || array_length(held, 1)::text || chr(30);
      v_out := v_out || v_token;
      v := substr(v, v_close + 6);
      CONTINUE;
    END IF;
    v_out := v_out || substr(v, 1, v_tick - 1);
    v := substr(v, v_tick);
    v_close := position('`' in substr(v, 2));
    IF v_close = 0 THEN
      v_out := v_out || v;
      EXIT;
    END IF;
    held := held || substr(v, 1, v_close + 1);
    v_token := chr(30) || 'HOLD' || array_length(held, 1)::text || chr(30);
    v_out := v_out || v_token;
    v := substr(v, v_close + 2);
  END LOOP;
  masked := v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notification_preview_body(p_content text, p_server_id uuid DEFAULT NULL::uuid, p_recipient_id uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v text := COALESCE(p_content, '');
  rec record;
  v_label text;
  v_channel_id uuid;
  v_role_server uuid;
  v_held text[];
  v_masked text;
  i integer;
BEGIN
  SELECT h.held, h.masked INTO v_held, v_masked
  FROM private.hold_preview_code(v) AS h;
  v := COALESCE(v_masked, v);
  v := regexp_replace(
    v,
    '\[([^\]]*\|\|[^\]]*)\]\((https?://[^\s)]+)\)',
    '[\1](Spoiler)',
    'gi'
  );
  v := regexp_replace(v, '\|\|.*?\|\|', 'Spoiler', 'g');
  v := regexp_replace(
    v,
    '\[([^\]]*Spoiler[^\]]*)\]\((https?://[^\s)]+)\)',
    '[\1](Spoiler)',
    'gi'
  );
  IF v_held IS NOT NULL THEN
    FOR i IN 1..COALESCE(array_length(v_held, 1), 0) LOOP
      v := replace(v, chr(30) || 'HOLD' || i::text || chr(30), v_held[i]);
    END LOOP;
  END IF;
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

DROP POLICY IF EXISTS "poll_votes_delete" ON public.poll_votes;
CREATE POLICY "poll_votes_delete"
  ON public.poll_votes
  FOR DELETE
  USING (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = poll_votes.message_id
        AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
        AND private.has_channel_permission(m.channel_id, 'SEND_MESSAGES')
        AND (
          private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= (now() - interval '1 minute')
        )
        AND NOT private.message_thread_write_locked(m.id)
    )
  );

DROP POLICY IF EXISTS "Members can view reactions" ON public.message_reactions;
CREATE POLICY "Members can view reactions"
  ON public.message_reactions
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = message_reactions.message_id
        AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= (now() - interval '1 minute')
        )
        AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
        AND private.viewer_can_read_channel_author(m.channel_id, message_reactions.user_id)
    )
  );

DROP INDEX IF EXISTS public.password_reset_requests_one_open_per_user_idx;
CREATE UNIQUE INDEX password_reset_requests_one_active_per_user_idx
  ON public.password_reset_requests (user_id)
  WHERE status IN ('open', 'processing');

CREATE OR REPLACE FUNCTION public.submit_password_reset_request(p_identifier text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_raw text := trim(coalesce(p_identifier, ''));
  v_user_id uuid;
  v_matches integer;
BEGIN
  IF v_raw = '' OR char_length(v_raw) > 320 THEN
    RETURN;
  END IF;

  IF position('@' in v_raw) > 0 THEN
    SELECT u.id
    INTO v_user_id
    FROM auth.users u
    WHERE lower(u.email) = lower(v_raw)
    LIMIT 1;
  END IF;

  IF v_user_id IS NULL THEN
    SELECT count(*)::integer
    INTO v_matches
    FROM public.profiles p
    WHERE lower(p.username) = lower(v_raw);
    IF v_matches <> 1 THEN
      RETURN;
    END IF;
    SELECT p.id
    INTO v_user_id
    FROM public.profiles p
    WHERE lower(p.username) = lower(v_raw);
  END IF;

  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.password_reset_requests r
    WHERE r.user_id = v_user_id
      AND r.status IN ('open', 'processing')
  ) THEN
    RETURN;
  END IF;

  BEGIN
    INSERT INTO public.password_reset_requests (user_id, identifier, status)
    VALUES (v_user_id, left(v_raw, 320), 'open');
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;
END;
$function$;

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
      OR (
        char_length(p_ch) = 1
        AND p_ch !~ '^[[:space:][:punct:]]$'
        AND p_ch !~ '^[[:cntrl:]]$'
      )
    );
$function$;

CREATE OR REPLACE FUNCTION private.hold_mention_urls(p_content text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT regexp_replace(
    regexp_replace(COALESCE(p_content, ''), 'https?://[^[:space:]]+', ' ', 'gi'),
    '<https?://[^>[:space:]]+>',
    ' ',
    'gi'
  );
$function$;

CREATE OR REPLACE FUNCTION private.text_has_broadcast_mention(p_text text, p_word text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_text, '');
  v_word text := lower(COALESCE(p_word, ''));
  i integer := 1;
  n integer;
  v_prev text;
  v_next text;
  v_rest text;
BEGIN
  IF v_word = '' THEN
    RETURN false;
  END IF;
  n := char_length(v);
  WHILE i <= n LOOP
    IF substr(v, i, 1) = '@' THEN
      v_rest := lower(substr(v, i + 1));
      IF v_rest LIKE v_word || '%' THEN
        v_prev := CASE WHEN i = 1 THEN '' ELSE substr(v, i - 1, 1) END;
        v_next := substr(v, i + 1 + char_length(v_word), 1);
        IF NOT private.mention_char_is_word(v_prev)
           AND NOT private.mention_char_is_word(v_next) THEN
          RETURN true;
        END IF;
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  RETURN false;
END;
$function$;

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
    -- Shape ran before strip. Re-check the stored poll after mention rewrite.
    IF NEW.poll IS NULL OR jsonb_typeof(NEW.poll) <> 'object' THEN
      RAISE EXCEPTION 'Poll payload must be a JSON object';
    END IF;
    IF btrim(COALESCE(NEW.poll ->> 'question', '')) = '' THEN
      RAISE EXCEPTION 'Poll question is required';
    END IF;
    IF jsonb_typeof(NEW.poll -> 'options') <> 'array'
       OR jsonb_array_length(NEW.poll -> 'options') < 2 THEN
      RAISE EXCEPTION 'Poll must have between 2 and 10 options';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.poll -> 'options') AS opt
      WHERE jsonb_typeof(opt) <> 'string'
         OR btrim(opt #>> '{}') = ''
    ) THEN
      RAISE EXCEPTION 'Poll options cannot be empty';
    END IF;
    IF (
      SELECT count(*) FROM jsonb_array_elements_text(NEW.poll -> 'options')
    ) <> (
      SELECT count(DISTINCT btrim(private.automod_normalize(opt)))
      FROM jsonb_array_elements_text(NEW.poll -> 'options') AS opt
    ) THEN
      RAISE EXCEPTION 'Poll options must be unique';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_message_mentions(p_message_id uuid, p_channel_id uuid, p_author_id uuid, p_content text)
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
  -- Keep default-ignorables so notify matches chips and strip. Hold URLs.
  v_scan := private.hold_mention_urls(private.without_markdown_code(p_content));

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

    v_everyone := private.text_has_broadcast_mention(v_scan, 'everyone');
    v_here := private.text_has_broadcast_mention(v_scan, 'here');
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

CREATE OR REPLACE FUNCTION public.set_manual_status(p_manual_status text, p_status_text text DEFAULT NULL::text, p_clear_status_text boolean DEFAULT false, p_clear_after_minutes integer DEFAULT NULL::integer, p_manual_clear_after_minutes integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  effective text;
  next_text text;
  text_expires timestamptz;
  manual_expires timestamptz;
  current_status text;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  if p_manual_status not in ('online', 'idle', 'dnd', 'offline') then
    raise exception 'Invalid manual status';
  end if;

  select status into current_status from public.profiles where id = uid;
  if p_manual_status = 'online' and coalesce(current_status, 'online') = 'idle' then
    effective := 'idle';
  else
    effective := p_manual_status;
  end if;

  if p_clear_status_text then
    next_text := null;
    text_expires := null;
  elsif p_status_text is not null then
    next_text := nullif(btrim(p_status_text), '');
    if next_text is null then
      text_expires := null;
    elsif p_clear_after_minutes is not null and p_clear_after_minutes > 0 then
      text_expires := now() + make_interval(mins => p_clear_after_minutes);
    else
      text_expires := null;
    end if;
  else
    next_text := (select status_text from public.profiles where id = uid);
    if next_text is null then
      text_expires := null;
    elsif p_clear_after_minutes is not null and p_clear_after_minutes > 0 then
      text_expires := now() + make_interval(mins => p_clear_after_minutes);
    elsif p_clear_after_minutes = 0 then
      text_expires := null;
    else
      text_expires := (select status_text_expires_at from public.profiles where id = uid);
    end if;
  end if;

  if p_manual_status = 'online' then
    manual_expires := null;
  elsif p_manual_clear_after_minutes is not null and p_manual_clear_after_minutes > 0 then
    manual_expires := now() + make_interval(mins => p_manual_clear_after_minutes);
  elsif p_manual_clear_after_minutes = 0 then
    manual_expires := null;
  else
    manual_expires := (select manual_status_expires_at from public.profiles where id = uid);
    if p_manual_clear_after_minutes is null then
      manual_expires := (select manual_status_expires_at from public.profiles where id = uid);
    end if;
  end if;

  update public.profiles
  set
    manual_status = p_manual_status,
    status = effective,
    last_seen_at = now(),
    status_text = next_text,
    status_text_expires_at = text_expires,
    manual_status_expires_at = manual_expires
  where id = uid;
end;
$function$;

REVOKE ALL ON FUNCTION private.hold_mention_urls(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.text_has_broadcast_mention(text, text) FROM PUBLIC;
