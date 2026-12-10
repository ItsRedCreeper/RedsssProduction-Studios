-- Pass 6: storage ACL, channel-perm membership, friends accept hijack,
-- block clears friendships, call roster delete, role hierarchy, READ_MESSAGE_HISTORY.

-- ---------------------------------------------------------------------------
-- 1) server-icons: only owner / MANAGE_SERVER for the folder's server
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "server_icons_auth_upload" ON storage.objects;
DROP POLICY IF EXISTS "server_icons_auth_update" ON storage.objects;
DROP POLICY IF EXISTS "server_icons_auth_delete" ON storage.objects;

CREATE POLICY "server_icons_manage_upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);

CREATE POLICY "server_icons_manage_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
)
WITH CHECK (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);

CREATE POLICY "server_icons_manage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);

-- ---------------------------------------------------------------------------
-- 2) server-emojis writes: MANAGE_EMOJIS (or owner)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can upload server emojis" ON storage.objects;
DROP POLICY IF EXISTS "Members can update server emojis files" ON storage.objects;
DROP POLICY IF EXISTS "Members can delete server emoji files" ON storage.objects;

CREATE POLICY "server_emojis_manage_upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

CREATE POLICY "server_emojis_manage_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
)
WITH CHECK (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

CREATE POLICY "server_emojis_manage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

-- ---------------------------------------------------------------------------
-- 3) Channel permission: non-members never get Allow via overrides
-- ---------------------------------------------------------------------------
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

  -- Non-members cannot gain channel access via @everyone / role / user Allows.
  IF NOT private.is_server_member_for(v_server_id, p_user_id) THEN
    RETURN false;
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

-- ---------------------------------------------------------------------------
-- 4) Friends: no client UPDATE (accept only via SECURITY DEFINER RPC)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can update own friendships" ON public.friends;

-- ---------------------------------------------------------------------------
-- 5) block_user clears friendship edges both ways
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_user(target_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF target_id IS NULL OR target_id = auth.uid() THEN
    RAISE EXCEPTION 'invalid target';
  END IF;

  DELETE FROM public.ignored_users
  WHERE ignorer_id = auth.uid() AND ignored_id = target_id;

  INSERT INTO public.blocked_users (blocker_id, blocked_id)
  VALUES (auth.uid(), target_id)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

  DELETE FROM public.friends
  WHERE (user_id = auth.uid() AND friend_id = target_id)
     OR (user_id = target_id AND friend_id = auth.uid());
END;
$$;

-- Mutual friends: hide anyone either side has blocked
CREATE OR REPLACE FUNCTION public.get_mutual_friends(other_user_id uuid)
RETURNS TABLE(id uuid, username text, avatar_url text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH my_friends AS (
    SELECT CASE
      WHEN f.user_id = auth.uid() THEN f.friend_id
      ELSE f.user_id
    END AS friend_id
    FROM public.friends f
    WHERE f.status = 'accepted'
      AND (f.user_id = auth.uid() OR f.friend_id = auth.uid())
  ),
  their_friends AS (
    SELECT CASE
      WHEN f.user_id = other_user_id THEN f.friend_id
      ELSE f.user_id
    END AS friend_id
    FROM public.friends f
    WHERE f.status = 'accepted'
      AND (f.user_id = other_user_id OR f.friend_id = other_user_id)
  )
  SELECT p.id, p.username, p.avatar_url, p.status
  FROM my_friends m
  JOIN their_friends t ON t.friend_id = m.friend_id
  JOIN public.profiles p ON p.id = m.friend_id
  WHERE m.friend_id IS DISTINCT FROM auth.uid()
    AND m.friend_id IS DISTINCT FROM other_user_id
    AND auth.uid() IS NOT NULL
    AND other_user_id IS NOT NULL
    AND auth.uid() <> other_user_id
    AND NOT public.are_users_blocked(auth.uid(), m.friend_id)
    AND NOT public.are_users_blocked(other_user_id, m.friend_id)
  ORDER BY p.username;
$$;

-- ---------------------------------------------------------------------------
-- 6) DM call roster: only self may delete own participant; session when empty
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "dm_call_participants_delete" ON public.dm_call_participants;
CREATE POLICY "dm_call_participants_delete"
ON public.dm_call_participants
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "dm_call_sessions_delete" ON public.dm_call_sessions;
CREATE POLICY "dm_call_sessions_delete"
ON public.dm_call_sessions
FOR DELETE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.dm_participants p
    WHERE p.conversation_id = dm_call_sessions.conversation_id
      AND p.user_id = (SELECT auth.uid())
      AND COALESCE(p.hidden, false) = false
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.dm_call_participants cp
    WHERE cp.conversation_id = dm_call_sessions.conversation_id
  )
);

DROP POLICY IF EXISTS "dm_call_sessions_update" ON public.dm_call_sessions;
CREATE POLICY "dm_call_sessions_update"
ON public.dm_call_sessions
FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.dm_participants p
    WHERE p.conversation_id = dm_call_sessions.conversation_id
      AND p.user_id = (SELECT auth.uid())
      AND COALESCE(p.hidden, false) = false
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.dm_participants p
    WHERE p.conversation_id = dm_call_sessions.conversation_id
      AND p.user_id = (SELECT auth.uid())
      AND COALESCE(p.hidden, false) = false
  )
);

-- Preserve original started_by on conflict updates from clients.
CREATE OR REPLACE FUNCTION public.dm_call_sessions_preserve_starter()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.started_by := OLD.started_by;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dm_call_sessions_preserve_starter ON public.dm_call_sessions;
CREATE TRIGGER trg_dm_call_sessions_preserve_starter
BEFORE UPDATE ON public.dm_call_sessions
FOR EACH ROW
EXECUTE FUNCTION public.dm_call_sessions_preserve_starter();

-- ---------------------------------------------------------------------------
-- 7) Role hierarchy: cannot manage roles at/above your top role (non-owners)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.member_top_role_position(
  p_server_id uuid,
  p_user_id uuid
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT COALESCE(MAX(r.position), -1)
  FROM public.member_roles mr
  JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
  WHERE mr.server_id = p_server_id AND mr.user_id = p_user_id;
$$;

CREATE OR REPLACE FUNCTION public.enforce_role_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_role_id uuid;
  v_role_pos integer;
  v_actor_pos integer;
  v_is_owner boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  IF TG_TABLE_NAME = 'roles' THEN
    v_server_id := COALESCE(NEW.server_id, OLD.server_id);
    v_role_id := COALESCE(NEW.id, OLD.id);
    v_role_pos := COALESCE(NEW.position, OLD.position);
  ELSE
    v_server_id := COALESCE(NEW.server_id, OLD.server_id);
    v_role_id := COALESCE(NEW.role_id, OLD.role_id);
    SELECT r.position INTO v_role_pos
    FROM public.roles r
    WHERE r.id = v_role_id AND r.server_id = v_server_id;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_actor_pos := private.member_top_role_position(v_server_id, v_uid);
  IF v_role_pos IS NULL OR v_actor_pos <= v_role_pos THEN
    RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_role_hierarchy_roles ON public.roles;
CREATE TRIGGER trg_enforce_role_hierarchy_roles
BEFORE INSERT OR UPDATE OR DELETE ON public.roles
FOR EACH ROW
EXECUTE FUNCTION public.enforce_role_hierarchy();

DROP TRIGGER IF EXISTS trg_enforce_role_hierarchy_member_roles ON public.member_roles;
CREATE TRIGGER trg_enforce_role_hierarchy_member_roles
BEFORE INSERT OR UPDATE OR DELETE ON public.member_roles
FOR EACH ROW
EXECUTE FUNCTION public.enforce_role_hierarchy();

-- ---------------------------------------------------------------------------
-- 8) READ_MESSAGE_HISTORY: no history without the permission
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_channel_messages(
  p_channel_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamp with time zone DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_limit integer;
  v_messages jsonb;
  v_ids uuid[];
  v_reactions jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN jsonb_build_object('messages', '[]'::jsonb, 'reactions', '[]'::jsonb);
  END IF;

  IF NOT private.is_server_member(v_server_id) THEN
    RAISE EXCEPTION 'Not a server member';
  END IF;

  IF NOT private.has_channel_permission_for(v_uid, p_channel_id, 'VIEW_CHANNEL') THEN
    RAISE EXCEPTION 'Missing View Channel permission';
  END IF;

  -- Without Read Message History, do not return prior messages (live via realtime).
  IF NOT private.has_channel_permission_for(v_uid, p_channel_id, 'READ_MESSAGE_HISTORY') THEN
    RETURN jsonb_build_object('messages', '[]'::jsonb, 'reactions', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at ASC), '[]'::jsonb)
  INTO v_messages
  FROM (
    SELECT
      m.id,
      m.channel_id,
      m.user_id,
      m.content,
      m.created_at,
      m.reply_to_id,
      m.pinned,
      m.edited_at,
      m.attachment_url,
      m.attachment_type,
      m.attachments,
      m.is_system,
      m.thread_id,
      m.message_kind,
      m.poll,
      m.forwarded_from,
      jsonb_build_object(
        'username', COALESCE(p.username, 'Unknown'),
        'avatar_url', p.avatar_url
      ) AS profiles,
      CASE
        WHEN parent.id IS NULL THEN NULL
        ELSE jsonb_build_object(
          'id', parent.id,
          'content', parent.content,
          'user_id', parent.user_id,
          'profiles', jsonb_build_object(
            'username', COALESCE(pp.username, 'Unknown'),
            'avatar_url', pp.avatar_url
          )
        )
      END AS reply_to
    FROM (
      SELECT *
      FROM public.messages m2
      WHERE m2.channel_id = p_channel_id
        AND (p_before IS NULL OR m2.created_at < p_before)
      ORDER BY m2.created_at DESC
      LIMIT v_limit
    ) m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    LEFT JOIN public.messages parent ON parent.id = m.reply_to_id
    LEFT JOIN public.profiles pp ON pp.id = parent.user_id
  ) r;

  SELECT COALESCE(array_agg((msg->>'id')::uuid), ARRAY[]::uuid[])
  INTO v_ids
  FROM jsonb_array_elements(v_messages) AS msg;

  IF cardinality(v_ids) = 0 THEN
    v_reactions := '[]'::jsonb;
  ELSE
    SELECT COALESCE(jsonb_agg(to_jsonb(rx)), '[]'::jsonb)
    INTO v_reactions
    FROM public.message_reactions rx
    WHERE rx.message_id = ANY (v_ids);
  END IF;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'reactions', v_reactions
  );
END;
$$;
