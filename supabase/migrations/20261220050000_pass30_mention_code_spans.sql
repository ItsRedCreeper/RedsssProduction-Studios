-- Mentions inside markdown code must not ping, and unauthorized strip must
-- leave code examples unchanged.

CREATE OR REPLACE FUNCTION private.without_markdown_code(p_content text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  v text := coalesce(p_content, '');
BEGIN
  v := regexp_replace(v, '```.*?```', ' ', 'g');
  v := regexp_replace(v, '`[^`]+`', ' ', 'g');
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION private.strip_unauthorized_mentions_outside_code(p_content text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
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
      v_chunk := v_rest;
      v_rest := '';
      v_chunk := regexp_replace(v_chunk, '<@&[0-9a-fA-F-]{36}>', '', 'g');
      v_chunk := regexp_replace(
        v_chunk,
        '(^|[[:space:]])@(everyone|here)([^[:alnum:]_]|$)',
        '\1\3',
        'gi'
      );
      v_out := v_out || v_chunk;
      EXIT;
    END IF;

    IF v_fence > 0 AND (v_tick = 0 OR v_fence <= v_tick) THEN
      v_chunk := substr(v_rest, 1, v_fence - 1);
      v_chunk := regexp_replace(v_chunk, '<@&[0-9a-fA-F-]{36}>', '', 'g');
      v_chunk := regexp_replace(
        v_chunk,
        '(^|[[:space:]])@(everyone|here)([^[:alnum:]_]|$)',
        '\1\3',
        'gi'
      );
      v_out := v_out || v_chunk;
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
    v_chunk := regexp_replace(v_chunk, '<@&[0-9a-fA-F-]{36}>', '', 'g');
    v_chunk := regexp_replace(
      v_chunk,
      '(^|[[:space:]])@(everyone|here)([^[:alnum:]_]|$)',
      '\1\3',
      'gi'
    );
    v_out := v_out || v_chunk;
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
$$;

CREATE OR REPLACE FUNCTION private.strip_unauthorized_channel_mentions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
  RETURN NEW;
END;
$$;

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
AS $$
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

  SELECT m.content, m.thread_id, m.channel_id, m.user_id, m.created_at
  INTO v_stored, v_thread_id, v_msg_channel, v_msg_author, v_msg_created
  FROM public.messages m
  WHERE m.id = p_message_id;

  IF v_stored IS NULL OR v_msg_author IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'message not found';
  END IF;
  IF v_msg_channel IS DISTINCT FROM p_channel_id THEN
    RAISE EXCEPTION 'channel mismatch';
  END IF;
  IF v_msg_created IS NULL OR v_msg_created < now() - interval '2 minutes' THEN
    RETURN;
  END IF;
  p_content := v_stored;
  v_scan := private.without_markdown_code(p_content);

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
  v_body := left(
    regexp_replace(
      regexp_replace(COALESCE(p_content, ''), '<a?:([A-Za-z0-9_]+):[0-9a-fA-F-]{36}>', ':\1:', 'g'),
      '<[^>]+>',
      '',
      'g'
    ),
    160
  );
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
    IF public.are_users_ignored(p_author_id, mention_user) THEN CONTINUE; END IF;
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
        IF public.are_users_ignored(p_author_id, target.id) THEN CONTINUE; END IF;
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

    v_everyone := v_scan ~* '(^|[[:space:]])@everyone([^[:alnum:]_]|$)';
    v_here := v_scan ~* '(^|[[:space:]])@here([^[:alnum:]_]|$)';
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
              COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
              AND p.last_seen_at IS NOT NULL
              AND p.last_seen_at > now() - interval '5 minutes'
            )
          )
      LOOP
        IF public.are_users_blocked(p_author_id, target.id) THEN CONTINUE; END IF;
        IF public.are_users_ignored(p_author_id, target.id) THEN CONTINUE; END IF;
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
$$;

REVOKE ALL ON FUNCTION private.without_markdown_code(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.strip_unauthorized_mentions_outside_code(text) FROM PUBLIC, anon, authenticated;
