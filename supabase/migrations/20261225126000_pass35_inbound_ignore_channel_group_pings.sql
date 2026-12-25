-- Pass 35: inbound ignore hid channel and group-DM mention/reply pings even
-- though those messages stay visible. Keep either-side ignore for 1:1 DMs.

CREATE OR REPLACE FUNCTION private.recipient_ignores_author(
  p_recipient uuid,
  p_author uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.ignored_users iu
    WHERE iu.ignorer_id = p_recipient
      AND iu.ignored_id = p_author
  );
$function$;

REVOKE ALL ON FUNCTION private.recipient_ignores_author(uuid, uuid) FROM PUBLIC, anon, authenticated;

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

  SELECT m.content, m.thread_id, m.channel_id, m.user_id, m.created_at, m.edited_at
  INTO v_stored, v_thread_id, v_msg_channel, v_msg_author, v_msg_created, v_msg_edited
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

CREATE OR REPLACE FUNCTION public.notify_dm_mentions(
  p_message_id uuid,
  p_conversation_id uuid,
  p_author_id uuid,
  p_content text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_stored text;
  v_msg_convo uuid;
  v_msg_author uuid;
  v_msg_created timestamptz;
  v_msg_edited timestamptz;
  v_scan text;
  mention_user uuid;
  v_author text;
  v_link text;
  v_body text;
  v_title text;
  v_is_group boolean;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF NOT public.is_dm_participant(p_conversation_id) THEN
    RAISE EXCEPTION 'not a DM participant';
  END IF;

  SELECT m.content, m.conversation_id, m.user_id, m.created_at, m.edited_at
    INTO v_stored, v_msg_convo, v_msg_author, v_msg_created, v_msg_edited
  FROM public.dm_messages m
  WHERE m.id = p_message_id;

  IF v_stored IS NULL OR v_msg_author IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'message not found';
  END IF;
  IF v_msg_convo IS DISTINCT FROM p_conversation_id THEN
    RAISE EXCEPTION 'conversation mismatch';
  END IF;
  IF v_msg_created IS NULL THEN
    RETURN;
  END IF;
  IF v_msg_created < now() - interval '2 minutes'
     AND (v_msg_edited IS NULL OR v_msg_edited < now() - interval '2 minutes') THEN
    RETURN;
  END IF;

  p_content := v_stored;
  v_scan := private.without_markdown_code(p_content);
  SELECT COALESCE(c.is_group, false) INTO v_is_group
  FROM public.dm_conversations c
  WHERE c.id = p_conversation_id;

  SELECT username INTO v_author FROM public.profiles WHERE id = p_author_id;
  v_link := '/messenger/channels/@me/' || p_conversation_id::text
    || '?msg=' || p_message_id::text;
  v_title := COALESCE(v_author, 'Someone') || ' mentioned you';

  FOR mention_user IN
    SELECT DISTINCT (m)[1]::uuid
    FROM regexp_matches(v_scan, '<@(?!&)([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    IF mention_user = p_author_id THEN CONTINUE; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = p_conversation_id
        AND p.user_id = mention_user
    ) THEN
      CONTINUE;
    END IF;
    IF public.are_users_blocked(p_author_id, mention_user) THEN CONTINUE; END IF;
    IF COALESCE(v_is_group, false) THEN
      IF private.recipient_ignores_author(mention_user, p_author_id) THEN CONTINUE; END IF;
    ELSE
      IF public.are_users_ignored(p_author_id, mention_user) THEN CONTINUE; END IF;
      IF private.dm_1to1_peer_blocked_or_ignored_for(p_conversation_id, mention_user) THEN
        CONTINUE;
      END IF;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = p_conversation_id
        AND p.user_id = mention_user
        AND COALESCE(p.hidden, false) = true
    ) THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = mention_user
        AND n.type = 'mention'
        AND n.meta->>'message_id' = p_message_id::text
    ) THEN
      CONTINUE;
    END IF;
    v_body := private.notification_preview_body(p_content, NULL, mention_user);
    INSERT INTO public.notifications (user_id, type, title, body, link, meta)
    VALUES (
      mention_user,
      'mention',
      v_title,
      v_body,
      v_link,
      jsonb_build_object(
        'message_id', p_message_id,
        'conversation_id', p_conversation_id,
        'actor_id', p_author_id,
        'actor_name', v_author
      )
    );
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_message_reply(
  p_message_id uuid,
  p_author_id uuid,
  p_reply_to_id uuid,
  p_content text,
  p_channel_id uuid DEFAULT NULL::uuid,
  p_conversation_id uuid DEFAULT NULL::uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_target uuid;
  v_author text;
  v_server_id uuid;
  v_server_name text;
  v_channel_name text;
  v_thread_id uuid;
  v_link text;
  v_title text;
  v_body text;
  v_meta jsonb;
  v_msg_channel uuid;
  v_msg_convo uuid;
  v_msg_reply uuid;
  v_msg_created timestamptz;
  v_stored text;
  v_is_group boolean := false;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF p_reply_to_id IS NULL THEN
    RETURN;
  END IF;

  IF p_channel_id IS NOT NULL THEN
    SELECT m.user_id, m.channel_id, m.content, m.thread_id, m.reply_to_id, m.created_at
    INTO v_target, v_msg_channel, v_stored, v_thread_id, v_msg_reply, v_msg_created
    FROM public.messages m
    WHERE m.id = p_message_id AND m.user_id = p_author_id;
    IF v_msg_channel IS DISTINCT FROM p_channel_id THEN
      RAISE EXCEPTION 'channel mismatch';
    END IF;
    IF v_msg_reply IS DISTINCT FROM p_reply_to_id
       OR v_msg_created IS NULL
       OR v_msg_created < now() - interval '2 minutes' THEN
      RETURN;
    END IF;
    SELECT m.user_id INTO v_target FROM public.messages m
    WHERE m.id = p_reply_to_id AND m.channel_id = p_channel_id;
    IF NOT private.has_channel_permission_for(p_author_id, p_channel_id, 'SEND_MESSAGES') THEN
      RAISE EXCEPTION 'missing send permission';
    END IF;
    p_content := COALESCE(v_stored, p_content);
  ELSIF p_conversation_id IS NOT NULL THEN
    IF NOT public.is_dm_participant(p_conversation_id) THEN
      RAISE EXCEPTION 'not a DM participant';
    END IF;
    SELECT m.user_id, m.conversation_id, m.content, m.reply_to_id, m.created_at
    INTO v_target, v_msg_convo, v_stored, v_msg_reply, v_msg_created
    FROM public.dm_messages m
    WHERE m.id = p_message_id AND m.user_id = p_author_id;
    IF v_msg_convo IS DISTINCT FROM p_conversation_id THEN
      RAISE EXCEPTION 'conversation mismatch';
    END IF;
    IF v_msg_reply IS DISTINCT FROM p_reply_to_id
       OR v_msg_created IS NULL
       OR v_msg_created < now() - interval '2 minutes' THEN
      RETURN;
    END IF;
    SELECT m.user_id INTO v_target FROM public.dm_messages m
    WHERE m.id = p_reply_to_id AND m.conversation_id = p_conversation_id;
    SELECT COALESCE(c.is_group, false) INTO v_is_group
    FROM public.dm_conversations c
    WHERE c.id = p_conversation_id;
    p_content := COALESCE(v_stored, p_content);
  END IF;

  IF v_target IS NULL OR v_target = p_author_id THEN
    RETURN;
  END IF;
  IF public.are_users_blocked(p_author_id, v_target) THEN
    RETURN;
  END IF;
  IF p_conversation_id IS NOT NULL AND NOT COALESCE(v_is_group, false) THEN
    IF public.are_users_ignored(p_author_id, v_target) THEN
      RETURN;
    END IF;
  ELSIF private.recipient_ignores_author(v_target, p_author_id) THEN
    RETURN;
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = p_conversation_id
        AND p.user_id = v_target
        AND COALESCE(p.hidden, false) = true
    ) THEN
      RETURN;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = v_target
      AND n.type = 'reply'
      AND n.meta->>'message_id' = p_message_id::text
  ) THEN
    RETURN;
  END IF;

  SELECT username INTO v_author FROM public.profiles WHERE id = p_author_id;
  v_body := private.notification_preview_body(p_content, NULL, v_target);

  IF p_channel_id IS NOT NULL THEN
    IF NOT private.has_channel_permission_for(v_target, p_channel_id, 'VIEW_CHANNEL') THEN
      RETURN;
    END IF;

    SELECT c.server_id, c.name, s.name
      INTO v_server_id, v_channel_name, v_server_name
    FROM public.channels c
    JOIN public.servers s ON s.id = c.server_id
    WHERE c.id = p_channel_id;

    v_link := '/messenger/channels/' || v_server_id::text || '/' || p_channel_id::text
      || '?msg=' || p_message_id::text;
    IF v_thread_id IS NOT NULL THEN
      v_link := v_link || '&thread=' || v_thread_id::text;
    END IF;
    v_title := COALESCE(v_author, 'Someone') || ' replied to you in ' || COALESCE(v_server_name, 'a server');
    v_body := private.notification_preview_body(p_content, v_server_id, v_target);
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

    INSERT INTO public.notifications (user_id, type, title, body, link, meta)
    VALUES (
      v_target,
      'reply',
      v_title,
      CASE
        WHEN v_channel_name IS NOT NULL THEN '#' || v_channel_name || ' · ' || COALESCE(v_body, '')
        ELSE v_body
      END,
      v_link,
      v_meta
    );
  ELSIF p_conversation_id IS NOT NULL THEN
    v_link := '/messenger/channels/@me/' || p_conversation_id::text
      || '?msg=' || p_message_id::text;
    v_title := COALESCE(v_author, 'Someone') || ' replied to you';
    INSERT INTO public.notifications (user_id, type, title, body, link, meta)
    VALUES (
      v_target,
      'reply',
      v_title,
      v_body,
      v_link,
      jsonb_build_object(
        'message_id', p_message_id,
        'conversation_id', p_conversation_id,
        'actor_id', p_author_id,
        'actor_name', v_author
      )
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notification_still_visible(n notifications)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
DECLARE
  message_id uuid;
  actor_id uuid;
  conversation_id uuid;
  v_is_group boolean;
BEGIN
  IF n.type IN ('mention', 'reply')
     OR coalesce(n.meta ->> 'message_id', '') <> '' THEN
    IF coalesce(n.meta ->> 'message_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    message_id := (n.meta ->> 'message_id')::uuid;
    IF coalesce(n.meta ->> 'conversation_id', '') <> '' THEN
      IF n.meta ->> 'conversation_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN false;
      END IF;
      conversation_id := (n.meta ->> 'conversation_id')::uuid;
      SELECT COALESCE(c.is_group, false) INTO v_is_group
      FROM public.dm_conversations c
      WHERE c.id = conversation_id;
      RETURN EXISTS (
        SELECT 1
        FROM public.dm_messages m
        JOIN public.dm_participants p
          ON p.conversation_id = m.conversation_id
         AND p.user_id = n.user_id
         AND COALESCE(p.hidden, false) = false
        WHERE m.id = message_id
          AND m.conversation_id = conversation_id
          AND NOT private.users_are_blocked(n.user_id, m.user_id)
          AND (
            CASE
              WHEN COALESCE(v_is_group, false) THEN
                NOT private.recipient_ignores_author(n.user_id, m.user_id)
              ELSE
                NOT private.users_are_ignored(n.user_id, m.user_id)
            END
          )
      );
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.messages m
      JOIN public.channels c ON c.id = m.channel_id
      JOIN public.server_members sm
        ON sm.server_id = c.server_id
       AND sm.user_id = n.user_id
      WHERE m.id = message_id
        AND m.created_at >= sm.joined_at
        AND NOT private.users_are_blocked(n.user_id, m.user_id)
        AND NOT private.recipient_ignores_author(n.user_id, m.user_id)
    );
  END IF;

  IF n.type = 'friend_request' THEN
    IF coalesce(n.meta ->> 'actor_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    actor_id := (n.meta ->> 'actor_id')::uuid;
    RETURN EXISTS (
      SELECT 1
      FROM public.friends f
      WHERE f.status = 'pending'
        AND f.user_id = actor_id
        AND f.friend_id = n.user_id
    );
  END IF;

  IF coalesce(n.meta ->> 'actor_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    actor_id := (n.meta ->> 'actor_id')::uuid;
    IF private.users_are_blocked(n.user_id, actor_id)
       OR private.users_are_ignored(n.user_id, actor_id) THEN
      RETURN false;
    END IF;
  END IF;

  RETURN true;
END;
$function$;
