-- Gate channel notifications + unread by View Channel for the target user.
-- Also resolve synced category overrides so SQL matches the client.

CREATE OR REPLACE FUNCTION private.is_server_member_for(
  p_server_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.server_members sm
    WHERE sm.server_id = p_server_id
      AND sm.user_id = p_user_id
  );
$$;

CREATE OR REPLACE FUNCTION private.has_server_permission_for(
  p_server_id uuid,
  p_user_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  role_perms jsonb;
  granted boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = p_user_id
  ) THEN
    RETURN true;
  END IF;

  IF NOT private.is_server_member_for(p_server_id, p_user_id) THEN
    RETURN false;
  END IF;

  FOR role_perms IN
    SELECT r.permissions
    FROM public.member_roles mr
    JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
    WHERE mr.server_id = p_server_id AND mr.user_id = p_user_id
  LOOP
    IF private.jsonb_flag(role_perms, 'ADMINISTRATOR') THEN
      RETURN true;
    END IF;
    IF private.jsonb_flag(role_perms, p_permission) THEN
      granted := true;
    END IF;
  END LOOP;

  IF NOT granted AND NOT EXISTS (
    SELECT 1 FROM public.member_roles mr
    WHERE mr.server_id = p_server_id AND mr.user_id = p_user_id
  ) AND p_permission IN (
    'VIEW_CHANNEL', 'SEND_MESSAGES', 'EMBED_LINKS', 'ATTACH_FILES',
    'ADD_REACTIONS', 'READ_MESSAGE_HISTORY', 'CONNECT', 'SPEAK',
    'CREATE_INVITES', 'CHANGE_NICKNAME'
  ) THEN
    granted := true;
  END IF;

  RETURN granted;
END;
$$;

CREATE OR REPLACE FUNCTION private.has_channel_permission_for(
  p_user_id uuid,
  p_channel_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_server_id uuid;
  v_overrides jsonb;
  base boolean;
  result boolean;
  ov boolean;
  role_id uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    c.server_id,
    CASE
      WHEN COALESCE(c.permissions_synced, false)
        AND c.category_id IS NOT NULL
      THEN COALESCE(cat.permission_overrides, '{}'::jsonb)
      ELSE COALESCE(c.permission_overrides, '{}'::jsonb)
    END
  INTO v_server_id, v_overrides
  FROM public.channels c
  LEFT JOIN public.channel_categories cat ON cat.id = c.category_id
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = p_user_id
  ) THEN
    RETURN true;
  END IF;

  IF private.has_server_permission_for(v_server_id, p_user_id, 'ADMINISTRATOR') THEN
    RETURN true;
  END IF;

  base := private.has_server_permission_for(v_server_id, p_user_id, p_permission);
  result := base;

  ov := private.override_flag(v_overrides, '@everyone', p_permission);
  IF ov IS NOT NULL THEN
    result := ov;
  END IF;

  FOR role_id IN
    SELECT mr.role_id
    FROM public.member_roles mr
    WHERE mr.server_id = v_server_id AND mr.user_id = p_user_id
  LOOP
    ov := private.override_flag(v_overrides, role_id::text, p_permission);
    IF ov IS NOT NULL THEN
      result := ov;
    END IF;
  END LOOP;

  ov := private.override_flag(v_overrides, 'user:' || p_user_id::text, p_permission);
  IF ov IS NOT NULL THEN
    result := ov;
  END IF;

  RETURN result;
END;
$$;

-- Keep auth.uid() helper aligned (category sync).
CREATE OR REPLACE FUNCTION private.has_channel_permission(
  p_channel_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT private.has_channel_permission_for(
    (SELECT auth.uid()),
    p_channel_id,
    p_permission
  );
$$;

-- Unread summary: only channels the caller can view.
CREATE OR REPLACE FUNCTION public.get_unread_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  channels_json jsonb;
  dms_json jsonb;
BEGIN
  IF uid IS NULL THEN
    RETURN jsonb_build_object('channels', '[]'::jsonb, 'dms', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.latest_at DESC), '[]'::jsonb)
  INTO channels_json
  FROM (
    SELECT
      c.id AS channel_id,
      c.server_id,
      c.name AS channel_name,
      s.name AS server_name,
      s.icon_url AS server_icon,
      COUNT(m.id)::int AS unread_count,
      MAX(m.created_at) AS latest_at
    FROM public.channels c
    JOIN public.servers s ON s.id = c.server_id
    JOIN public.server_members sm
      ON sm.server_id = c.server_id AND sm.user_id = uid
    LEFT JOIN public.user_channel_reads r
      ON r.channel_id = c.id AND r.user_id = uid
    JOIN public.messages m
      ON m.channel_id = c.id
     AND m.user_id IS DISTINCT FROM uid
     AND COALESCE(m.is_system, false) = false
     AND m.created_at > COALESCE(r.last_read_at, '-infinity'::timestamptz)
    WHERE c.type = 'text'
      AND private.has_channel_permission_for(uid, c.id, 'VIEW_CHANNEL')
    GROUP BY c.id, c.server_id, c.name, s.name, s.icon_url
    HAVING COUNT(m.id) > 0
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.latest_at DESC), '[]'::jsonb)
  INTO dms_json
  FROM (
    SELECT
      d.id AS conversation_id,
      d.is_group,
      d.name AS group_name,
      COUNT(m.id)::int AS unread_count,
      MAX(m.created_at) AS latest_at,
      (
        SELECT p.user_id
        FROM public.dm_participants p
        WHERE p.conversation_id = d.id AND p.user_id <> uid
        ORDER BY p.user_id
        LIMIT 1
      ) AS other_user_id,
      (
        SELECT pr.username
        FROM public.dm_participants p
        JOIN public.profiles pr ON pr.id = p.user_id
        WHERE p.conversation_id = d.id AND p.user_id <> uid
        ORDER BY p.user_id
        LIMIT 1
      ) AS other_username,
      (
        SELECT pr.avatar_url
        FROM public.dm_participants p
        JOIN public.profiles pr ON pr.id = p.user_id
        WHERE p.conversation_id = d.id AND p.user_id <> uid
        ORDER BY p.user_id
        LIMIT 1
      ) AS other_avatar_url
    FROM public.dm_conversations d
    JOIN public.dm_participants me
      ON me.conversation_id = d.id AND me.user_id = uid AND COALESCE(me.hidden, false) = false
    LEFT JOIN public.user_dm_reads r
      ON r.conversation_id = d.id AND r.user_id = uid
    JOIN public.dm_messages m
      ON m.conversation_id = d.id
     AND m.user_id IS DISTINCT FROM uid
     AND m.created_at > COALESCE(r.last_read_at, '-infinity'::timestamptz)
    GROUP BY d.id, d.is_group, d.name
    HAVING COUNT(m.id) > 0
  ) t;

  RETURN jsonb_build_object('channels', channels_json, 'dms', dms_json);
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
  mention_user uuid;
  mention_role uuid;
  target record;
  mention text;
  v_link text;
  v_body text;
  v_title text;
  v_meta jsonb;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  SELECT c.server_id, c.name, s.name
    INTO v_server_id, v_channel_name, v_server_name
  FROM public.channels c
  JOIN public.servers s ON s.id = c.server_id
  WHERE c.id = p_channel_id;
  IF v_server_id IS NULL THEN RETURN; END IF;

  SELECT m.thread_id INTO v_thread_id FROM public.messages m WHERE m.id = p_message_id;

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
    FROM regexp_matches(p_content, '<@(?!&)([0-9a-fA-F-]{36})>', 'g') AS m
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
    ) THEN
      INSERT INTO public.notifications (user_id, type, title, body, link, meta)
      VALUES (mention_user, 'mention', v_title, v_body, v_link, v_meta);
    END IF;
  END LOOP;

  FOR mention_role IN
    SELECT DISTINCT (m)[1]::uuid
    FROM regexp_matches(p_content, '<@&([0-9a-fA-F-]{36})>', 'g') AS m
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
      INSERT INTO public.notifications (user_id, type, title, body, link, meta)
      VALUES (
        target.id,
        'mention',
        'You were mentioned in #' || COALESCE(v_channel_name, 'channel') || ' · ' || COALESCE(v_server_name, 'Server'),
        v_body,
        v_link,
        v_meta || jsonb_build_object('role_mention', true)
      );
    END LOOP;
  END LOOP;

  FOR mention IN
    SELECT DISTINCT lower(m[1])
    FROM regexp_matches(p_content, '@([A-Za-z0-9_.-]+)', 'g') AS m
  LOOP
    FOR target IN
      SELECT p.id
      FROM public.profiles p
      JOIN public.server_members sm ON sm.user_id = p.id AND sm.server_id = v_server_id
      WHERE lower(p.username) = mention
        AND p.id <> p_author_id
    LOOP
      IF public.are_users_blocked(p_author_id, target.id) THEN CONTINUE; END IF;
      IF public.are_users_ignored(p_author_id, target.id) THEN CONTINUE; END IF;
      IF NOT private.has_channel_permission_for(target.id, p_channel_id, 'VIEW_CHANNEL') THEN
        CONTINUE;
      END IF;
      INSERT INTO public.notifications (user_id, type, title, body, link, meta)
      VALUES (target.id, 'mention', v_title, v_body, v_link, v_meta);
    END LOOP;
  END LOOP;
END;
$$;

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
AS $$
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
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF p_reply_to_id IS NULL THEN
    RETURN;
  END IF;

  IF p_channel_id IS NOT NULL THEN
    SELECT m.user_id INTO v_target FROM public.messages m WHERE m.id = p_reply_to_id;
    SELECT m.thread_id INTO v_thread_id FROM public.messages m WHERE m.id = p_message_id;
  ELSIF p_conversation_id IS NOT NULL THEN
    SELECT m.user_id INTO v_target FROM public.dm_messages m WHERE m.id = p_reply_to_id;
  END IF;

  IF v_target IS NULL OR v_target = p_author_id THEN
    RETURN;
  END IF;
  IF public.are_users_blocked(p_author_id, v_target) THEN
    RETURN;
  END IF;
  IF public.are_users_ignored(p_author_id, v_target) THEN
    RETURN;
  END IF;

  SELECT username INTO v_author FROM public.profiles WHERE id = p_author_id;
  v_body := left(
    regexp_replace(
      regexp_replace(COALESCE(p_content, ''), '<a?:([A-Za-z0-9_]+):[0-9a-fA-F-]{36}>', ':\1:', 'g'),
      '<[^>]+>',
      '',
      'g'
    ),
    160
  );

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
$$;

-- Clean up existing channel notifications for users who cannot view those channels.
DELETE FROM public.notifications n
WHERE n.type IN ('mention', 'reply')
  AND (n.meta ? 'channel_id')
  AND COALESCE((n.meta->>'channel_id'), '') ~* '^[0-9a-f-]{36}$'
  AND NOT private.has_channel_permission_for(
    n.user_id,
    (n.meta->>'channel_id')::uuid,
    'VIEW_CHANNEL'
  );
