-- Pass 24: server owner delete cascade, create_group_dm RPC, private channel
-- MANAGE_CHANNELS isolation, public preview & reactions read-history limits,
-- Invisible presence/activity privacy, DM participant lock, timed-out moderators.

-- ============================================================================
-- 1. Fix server owner DELETE cascade in enforce_role_hierarchy
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_role_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_role_pos int;
  v_is_default boolean;
  v_actor_pos int;
  v_target_user uuid;
  v_target_pos int;
  v_key text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'roles' THEN
    IF TG_OP = 'UPDATE'
       AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.server_id IS DISTINCT FROM OLD.server_id) THEN
      RAISE EXCEPTION 'Cannot move a role';
    END IF;
    v_server_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.server_id ELSE OLD.server_id END;
    -- Allow cascaded role deletes when the parent server has already been deleted.
    IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id) THEN
      RETURN OLD;
    END IF;
    IF EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_uid) THEN
      RETURN COALESCE(NEW, OLD);
    END IF;
    v_actor_pos := private.member_top_role_position(v_server_id, v_uid);
    IF TG_OP <> 'INSERT' AND (OLD.position IS NULL OR v_actor_pos <= OLD.position) THEN
      RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
    END IF;
    IF TG_OP <> 'DELETE' AND (NEW.position IS NULL OR v_actor_pos <= NEW.position) THEN
      RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
    END IF;
    IF TG_OP <> 'DELETE' AND NEW.permissions IS NOT NULL
       AND NOT private.has_server_permission_for(v_server_id, v_uid, 'ADMINISTRATOR') THEN
      FOR v_key IN SELECT jsonb_object_keys(NEW.permissions)
      LOOP
        IF private.jsonb_flag(NEW.permissions, v_key)
           AND NOT private.has_server_permission_for(v_server_id, v_uid, v_key) THEN
          RAISE EXCEPTION 'Cannot grant permission you do not have: %', v_key;
        END IF;
      END LOOP;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- member_roles
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'member_roles rows cannot be updated';
  END IF;
  v_server_id := COALESCE(NEW.server_id, OLD.server_id);
  -- Allow cascaded member_roles deletes when the parent server has already been deleted.
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id) THEN
    RETURN OLD;
  END IF;
  v_target_user := COALESCE(NEW.user_id, OLD.user_id);
  SELECT r.position, COALESCE(r.is_default, false)
    INTO v_role_pos, v_is_default
  FROM public.roles r
  WHERE r.id = COALESCE(NEW.role_id, OLD.role_id)
    AND r.server_id = v_server_id;

  IF EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_uid) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF v_target_user = v_uid THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    IF v_is_default THEN
      RETURN NEW;
    END IF;
  END IF;
  v_actor_pos := private.member_top_role_position(v_server_id, v_uid);
  IF v_role_pos IS NULL OR v_actor_pos <= v_role_pos THEN
    RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
  END IF;
  IF v_target_user IS DISTINCT FROM v_uid THEN
    IF EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_target_user) THEN
      RAISE EXCEPTION 'Cannot manage the server owner''s roles';
    END IF;
    v_target_pos := private.member_top_role_position(v_server_id, v_target_user);
    IF v_actor_pos <= v_target_pos THEN
      RAISE EXCEPTION 'Cannot manage roles for a member at or above your highest role';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- ============================================================================
-- 2. Atomic create_group_dm RPC (fixes RLS RETURNING + STABLE is_dm_participant)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_group_dm(
  p_name text DEFAULT NULL,
  p_member_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_members uuid[];
  v_convo_id uuid;
  v_clean_name text := NULLIF(left(btrim(COALESCE(p_name, '')), 100), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT m), ARRAY[]::uuid[])
  INTO v_members
  FROM unnest(COALESCE(p_member_ids, ARRAY[]::uuid[])) AS m
  WHERE m IS NOT NULL AND m IS DISTINCT FROM v_uid;

  IF array_length(v_members, 1) IS NULL OR array_length(v_members, 1) < 2 THEN
    RAISE EXCEPTION 'Pick at least two friends for a group DM';
  END IF;
  IF array_length(v_members, 1) > 9 THEN
    RAISE EXCEPTION 'Group DMs are limited to 10 members';
  END IF;

  -- Every member must be an accepted friend of the creator and not blocked/ignored.
  IF EXISTS (
    SELECT 1
    FROM unnest(v_members) AS m
    WHERE NOT EXISTS (
      SELECT 1 FROM public.friends f
      WHERE f.status = 'accepted'
        AND (
          (f.user_id = v_uid AND f.friend_id = m)
          OR (f.user_id = m AND f.friend_id = v_uid)
        )
    )
  ) THEN
    RAISE EXCEPTION 'Group DMs can only include friends';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_members) AS m
    WHERE public.are_users_blocked(v_uid, m)
       OR private.users_are_ignored(v_uid, m)
       OR private.users_are_ignored(m, v_uid)
  ) THEN
    RAISE EXCEPTION 'Cannot add a blocked or ignored user';
  END IF;

  -- No pair of invitees may be blocked/ignored with each other.
  IF EXISTS (
    SELECT 1
    FROM unnest(v_members) AS a
    JOIN unnest(v_members) AS b ON a < b
    WHERE private.users_are_blocked(a, b)
       OR private.users_are_ignored(a, b)
       OR private.users_are_ignored(b, a)
  ) THEN
    RAISE EXCEPTION 'Cannot add a user blocked with another group member';
  END IF;

  INSERT INTO public.dm_conversations (is_group, name, owner_id)
  VALUES (true, v_clean_name, v_uid)
  RETURNING id INTO v_convo_id;

  PERFORM set_config('app.dm_bypass', '1', true);
  INSERT INTO public.dm_participants (conversation_id, user_id, hidden)
  SELECT v_convo_id, u, false
  FROM unnest(array_prepend(v_uid, v_members)) AS u;

  RETURN v_convo_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_group_dm(text, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_group_dm(text, uuid[]) TO authenticated;

-- ============================================================================
-- 3. Restrict MANAGE_CHANNELS from viewing/editing hidden private channels/cats
--    and block timed-out moderators from managing channels/categories
-- ============================================================================
DROP POLICY IF EXISTS "Manage channels with permission" ON public.channels;

CREATE POLICY "Manage channels insert" ON public.channels
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channels.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'MANAGE_CHANNELS')
        OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

CREATE POLICY "Manage channels update" ON public.channels
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channels.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND private.has_channel_permission(id, 'VIEW_CHANNEL')
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channels.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR private.has_server_permission(server_id, 'MANAGE_CHANNELS')
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

CREATE POLICY "Manage channels delete" ON public.channels
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channels.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND private.has_channel_permission(id, 'VIEW_CHANNEL')
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Manage categories with permission" ON public.channel_categories;
DROP POLICY IF EXISTS "Members can view categories" ON public.channel_categories;

CREATE POLICY "Members can view categories" ON public.channel_categories
  FOR SELECT TO authenticated
  USING (
    private.is_server_member(server_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      OR EXISTS (
        SELECT 1 FROM public.channels c
        WHERE c.category_id = channel_categories.id
          AND private.has_channel_permission(c.id, 'VIEW_CHANNEL')
      )
      OR (
        private.has_server_permission(server_id, 'MANAGE_CHANNELS')
        AND NOT EXISTS (
          SELECT 1 FROM public.channels c
          WHERE c.category_id = channel_categories.id
        )
      )
    )
  );

CREATE POLICY "Manage categories insert" ON public.channel_categories
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'MANAGE_CHANNELS')
        OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

CREATE POLICY "Manage categories update" ON public.channel_categories
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND NOT EXISTS (
            SELECT 1 FROM public.channels c
            WHERE c.category_id = channel_categories.id
              AND NOT private.has_channel_permission(c.id, 'VIEW_CHANNEL')
          )
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR private.has_server_permission(server_id, 'MANAGE_CHANNELS')
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

CREATE POLICY "Manage categories delete" ON public.channel_categories
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND NOT EXISTS (
            SELECT 1 FROM public.channels c
            WHERE c.category_id = channel_categories.id
              AND NOT private.has_channel_permission(c.id, 'VIEW_CHANNEL')
          )
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

-- ============================================================================
-- 4. Enforce READ_MESSAGE_HISTORY in get_public_channel_messages
-- ============================================================================
CREATE OR REPLACE FUNCTION private.channel_history_hidden_from_everyone(p_channel_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_server uuid;
  v_overrides jsonb;
  v_role uuid;
  v_perms jsonb;
  v_read boolean;
  v_ov boolean;
BEGIN
  SELECT
    c.server_id,
    CASE
      WHEN COALESCE(c.permissions_synced, false)
        AND c.category_id IS NOT NULL
        AND cat.id IS NOT NULL
        THEN COALESCE(cat.permission_overrides, '{}'::jsonb)
      ELSE COALESCE(c.permission_overrides, '{}'::jsonb)
    END
  INTO v_server, v_overrides
  FROM public.channels c
  LEFT JOIN public.channel_categories cat
    ON cat.id = c.category_id
   AND cat.server_id = c.server_id
  WHERE c.id = p_channel_id;

  IF v_server IS NULL THEN
    RETURN true;
  END IF;

  SELECT r.id, r.permissions INTO v_role, v_perms
  FROM public.roles r
  WHERE r.server_id = v_server AND r.is_default
  LIMIT 1;

  v_read := private.jsonb_flag(v_perms, 'READ_MESSAGE_HISTORY');
  IF v_role IS NULL THEN
    v_read := true;
  END IF;
  v_ov := private.override_flag(v_overrides, '@everyone', 'READ_MESSAGE_HISTORY');
  IF v_ov IS NOT NULL THEN
    v_read := v_ov;
  END IF;
  IF v_role IS NOT NULL THEN
    v_ov := private.override_flag(v_overrides, v_role::text, 'READ_MESSAGE_HISTORY');
    IF v_ov IS NOT NULL THEN
      v_read := v_ov;
    END IF;
  END IF;
  RETURN NOT COALESCE(v_read, false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_channel_messages(
  p_channel_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamp with time zone DEFAULT NULL::timestamp with time zone
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_limit integer;
  v_rows jsonb;
  v_member boolean;
  v_can_history boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT private.preview_guest_can_view_channel(p_channel_id) THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT private.is_server_member(c.server_id)
    INTO v_member
  FROM public.channels c
  WHERE c.id = p_channel_id;

  IF COALESCE(v_member, false) THEN
    v_can_history := private.has_channel_permission(p_channel_id, 'READ_MESSAGE_HISTORY');
  ELSE
    v_can_history := NOT private.channel_history_hidden_from_everyone(p_channel_id);
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);

  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at ASC), '[]'::jsonb)
  INTO v_rows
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
      jsonb_build_object(
        'id', p.id,
        'username', COALESCE(p.username, 'Unknown'),
        'avatar_url', p.avatar_url,
        'status', CASE
          WHEN NOT COALESCE(v_member, false) THEN 'offline'
          WHEN private.users_are_blocked(auth.uid(), m.user_id) THEN 'offline'
          WHEN COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
            AND COALESCE(p.manual_status, '') <> 'offline' THEN p.status
          ELSE 'offline'
        END
      ) AS profiles
    FROM public.messages m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    WHERE m.channel_id = p_channel_id
      AND m.thread_id IS NULL
      AND NOT private.viewer_hides_author(m.user_id)
      AND (v_can_history OR m.created_at >= now() - interval '1 minute')
      AND (p_before IS NULL OR m.created_at < p_before)
    ORDER BY m.created_at DESC
    LIMIT v_limit
  ) r;

  RETURN v_rows;
END;
$function$;

-- ============================================================================
-- 5. Hide status_text, last_seen_at, manual_status, and activity while Invisible
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_profile_presence(p_user_ids uuid[])
 RETURNS TABLE(
   id uuid,
   status text,
   status_text text,
   last_seen_at timestamp with time zone,
   manual_status text,
   manual_status_expires_at timestamp with time zone,
   status_text_expires_at timestamp with time zone
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    p.id,
    CASE
      WHEN p.id = auth.uid() THEN p.status
      WHEN private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN 'offline'
      ELSE p.status
    END AS status,
    CASE
      WHEN p.id = auth.uid() THEN p.status_text
      WHEN private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.status_text
    END AS status_text,
    CASE
      WHEN p.id = auth.uid() THEN p.last_seen_at
      WHEN private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.last_seen_at
    END AS last_seen_at,
    CASE
      WHEN p.id = auth.uid() THEN p.manual_status
      WHEN private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.manual_status
    END AS manual_status,
    CASE
      WHEN p.id = auth.uid() THEN p.manual_status_expires_at
      WHEN private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.manual_status_expires_at
    END AS manual_status_expires_at,
    CASE
      WHEN p.id = auth.uid() THEN p.status_text_expires_at
      WHEN private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.status_text_expires_at
    END AS status_text_expires_at
  FROM public.profiles p
  WHERE auth.uid() IS NOT NULL
    AND p.id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]));
$function$;

CREATE OR REPLACE FUNCTION public.get_user_activities(p_user_ids uuid[])
 RETURNS TABLE(
   user_id uuid,
   activity_type text,
   context_id text,
   context_name text,
   context_extra text,
   is_public_context boolean,
   updated_at timestamp with time zone
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    a.user_id,
    a.activity_type,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_id
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_id
    END AS context_id,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_name
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_name
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN
          CASE
            WHEN a.context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND NOT private.has_channel_permission_for(
                auth.uid(),
                a.context_extra::uuid,
                'VIEW_CHANNEL'
              )
              AND NOT (
                COALESCE(s.is_public, false)
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.server_members sm
                  WHERE sm.user_id = auth.uid()
                    AND sm.server_id = s.id
                )
                AND NOT private.channel_hidden_from_everyone(a.context_extra::uuid)
              )
            THEN COALESCE(s.name, a.context_name)
            ELSE a.context_name
          END
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_name
    END AS context_name,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_extra
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_extra
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN
          CASE
            WHEN a.context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND NOT private.has_channel_permission_for(
                auth.uid(),
                a.context_extra::uuid,
                'VIEW_CHANNEL'
              )
              AND NOT (
                COALESCE(s.is_public, false)
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.server_members sm
                  WHERE sm.user_id = auth.uid()
                    AND sm.server_id = s.id
                )
                AND NOT private.channel_hidden_from_everyone(a.context_extra::uuid)
              )
            THEN NULL
            ELSE a.context_extra
          END
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_extra
    END AS context_extra,
    COALESCE(s.is_public, a.is_public_context) AS is_public_context,
    a.updated_at
  FROM public.user_activity a
  JOIN public.profiles p ON p.id = a.user_id
  LEFT JOIN public.servers s
    ON a.activity_type IN ('server', 'voice')
   AND s.id::text = a.context_id
  WHERE auth.uid() IS NOT NULL
    AND a.user_id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]))
    AND (
      a.user_id = auth.uid()
      OR (
        COALESCE(p.status, 'offline') <> 'offline'
        AND COALESCE(p.manual_status, '') <> 'offline'
        AND EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND (
              (f.user_id = auth.uid() AND f.friend_id = a.user_id)
              OR (f.friend_id = auth.uid() AND f.user_id = a.user_id)
            )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.ignored_users iu
          WHERE (iu.ignorer_id = auth.uid() AND iu.ignored_id = a.user_id)
             OR (iu.ignorer_id = a.user_id AND iu.ignored_id = auth.uid())
        )
        AND NOT private.users_are_blocked(auth.uid(), a.user_id)
      )
    );
$function$;

CREATE OR REPLACE FUNCTION public.set_user_activity(
  p_activity_type text,
  p_context_id text DEFAULT NULL::text,
  p_context_name text DEFAULT NULL::text,
  p_context_extra text DEFAULT NULL::text,
  p_is_public boolean DEFAULT true
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_channel uuid;
  v_name text := p_context_name;
  v_extra text := p_context_extra;
  v_context text := p_context_id;
  v_server_name text;
  v_public boolean := COALESCE(p_is_public, true);
  v_type text := COALESCE(NULLIF(trim(p_activity_type), ''), 'other');
  v_member boolean;
  v_is_public boolean;
  v_group boolean;
  v_peer uuid;
  v_peer_name text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Skip activity writes while the user is Invisible (manual_status = 'offline').
  IF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND COALESCE(p.manual_status, '') = 'offline'
  ) THEN
    DELETE FROM public.user_activity WHERE user_id = auth.uid();
    RETURN;
  END IF;

  IF v_type IN ('server', 'voice') THEN
    SELECT s.name, s.is_public, true
      INTO v_server_name, v_is_public, v_member
    FROM public.servers s
    WHERE s.id::text = p_context_id
      AND EXISTS (
        SELECT 1
        FROM public.server_members sm
        WHERE sm.server_id = s.id
          AND sm.user_id = auth.uid()
      );

    IF v_server_name IS NULL THEN
      v_name := NULL;
      v_extra := NULL;
      v_context := NULL;
      v_public := false;
    ELSE
      v_public := COALESCE(v_is_public, false);
      IF v_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_channel := v_extra::uuid;
        IF NOT EXISTS (
          SELECT 1
          FROM public.channels c
          WHERE c.id = v_channel
            AND c.server_id::text = p_context_id
        ) OR private.channel_hidden_from_everyone(v_channel)
          OR NOT private.has_channel_permission_for(auth.uid(), v_channel, 'VIEW_CHANNEL') THEN
          v_name := v_server_name;
          v_extra := NULL;
        END IF;
      END IF;
    END IF;
  ELSIF v_type = 'dm' THEN
    v_public := false;
    IF v_context IS NULL
       OR v_context !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NOT public.is_dm_participant(v_context::uuid) THEN
      v_name := NULL;
      v_extra := NULL;
      v_context := NULL;
    ELSE
      SELECT COALESCE(d.is_group, false) INTO v_group
      FROM public.dm_conversations d
      WHERE d.id = v_context::uuid;
      IF COALESCE(v_group, false) THEN
        v_name := 'a group DM';
        v_extra := NULL;
      ELSE
        SELECT other.user_id INTO v_peer
        FROM public.dm_participants other
        WHERE other.conversation_id = v_context::uuid
          AND other.user_id <> auth.uid()
        LIMIT 1;
        IF v_peer IS NULL OR private.users_are_blocked(auth.uid(), v_peer) THEN
          v_name := NULL;
          v_extra := NULL;
          v_context := NULL;
        ELSE
          SELECT COALESCE(username, 'Someone') INTO v_peer_name
          FROM public.profiles WHERE id = v_peer;
          v_name := v_peer_name;
          v_extra := v_peer::text;
        END IF;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.user_activity (
    user_id, activity_type, context_id, context_name, context_extra, is_public_context, updated_at
  ) VALUES (
    auth.uid(), v_type, v_context, v_name, v_extra, v_public, now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    activity_type = excluded.activity_type,
    context_id = excluded.context_id,
    context_name = excluded.context_name,
    context_extra = excluded.context_extra,
    is_public_context = excluded.is_public_context,
    updated_at = now();
END;
$function$;

-- ============================================================================
-- 6. Serialize dm_participants_insert_guard on dm_conversations FOR UPDATE
-- ============================================================================
CREATE OR REPLACE FUNCTION private.dm_participants_insert_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_group boolean;
  v_owner uuid;
  v_count integer;
BEGIN
  IF current_setting('app.dm_bypass', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Lock the conversation row so concurrent inserts cannot bypass the 2 / 10 member cap.
  SELECT COALESCE(d.is_group, false), d.owner_id
  INTO v_is_group, v_owner
  FROM public.dm_conversations d
  WHERE d.id = NEW.conversation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found';
  END IF;

  SELECT COUNT(*)::int INTO v_count
  FROM public.dm_participants p
  WHERE p.conversation_id = NEW.conversation_id;

  IF v_is_group AND v_count >= 10 THEN
    RAISE EXCEPTION 'Group DMs are limited to 10 members';
  END IF;

  IF NEW.user_id IS DISTINCT FROM v_uid THEN
    IF NOT public.is_dm_participant(NEW.conversation_id) THEN
      RAISE EXCEPTION 'Not a DM participant';
    END IF;
    IF public.are_users_blocked(v_uid, NEW.user_id) THEN
      RAISE EXCEPTION 'Cannot add a blocked user';
    END IF;
    IF private.users_are_ignored(v_uid, NEW.user_id) THEN
      RAISE EXCEPTION 'Cannot add an ignored user';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = NEW.conversation_id
        AND p.user_id IS DISTINCT FROM NEW.user_id
        AND (
          private.users_are_blocked(p.user_id, NEW.user_id)
          OR private.users_are_ignored(p.user_id, NEW.user_id)
          OR private.users_are_ignored(NEW.user_id, p.user_id)
        )
    ) THEN
      RAISE EXCEPTION 'Cannot add a user blocked with a group member';
    END IF;
    IF v_is_group THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.status = 'accepted'
          AND (
            (f.user_id = v_uid AND f.friend_id = NEW.user_id)
            OR (f.user_id = NEW.user_id AND f.friend_id = v_uid)
          )
      ) THEN
        RAISE EXCEPTION 'Group DMs can only include friends';
      END IF;
      RETURN NEW;
    END IF;
    IF v_count = 1 THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot add members to a 1:1 DM';
  END IF;

  IF v_count = 0 THEN
    IF v_owner IS NOT NULL AND v_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Cannot join this DM';
    END IF;
    RETURN NEW;
  END IF;

  IF public.is_dm_participant(NEW.conversation_id) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cannot join this DM';
END;
$function$;

-- ============================================================================
-- 7. Enforce READ_MESSAGE_HISTORY on message_reactions SELECT
-- ============================================================================
DROP POLICY IF EXISTS "Members can view reactions" ON public.message_reactions;

CREATE POLICY "Members can view reactions" ON public.message_reactions
  FOR SELECT TO authenticated
  USING (
    NOT private.viewer_hides_author(user_id)
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_reactions.message_id
        AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= now() - interval '1 minute'
        )
        AND NOT private.viewer_hides_author(m.user_id)
    )
  );

-- ============================================================================
-- 8. Block timed-out moderators from kick, ban, timeout, roles, emojis, stickers
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_kick_hierarchy()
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
BEGIN
  IF v_uid IS NULL THEN
    RETURN OLD;
  END IF;
  IF OLD.user_id = v_uid THEN
    RETURN OLD;
  END IF;
  IF current_setting('app.ban_remove', true) = '1' THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = OLD.server_id) THEN
    RETURN OLD;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    DELETE FROM public.invites
    WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;
    RETURN OLD;
  END IF;

  IF private.member_is_timed_out(OLD.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot kick members';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = OLD.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot kick the server owner';
  END IF;

  IF NOT (
    private.has_server_permission(OLD.server_id, 'KICK_MEMBERS')
    OR private.has_server_permission(OLD.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Kick Members permission';
  END IF;

  v_actor_pos := private.member_top_role_position(OLD.server_id, v_uid);
  v_target_pos := private.member_top_role_position(OLD.server_id, OLD.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot kick a member at or above your highest role';
  END IF;

  DELETE FROM public.invites
  WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;

  RETURN OLD;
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
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.banned_by IS NULL
     AND OLD.banned_by IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.banned_by) THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    IF NEW.banned_by IS NULL THEN
      NEW.banned_by := v_uid;
    END IF;
    RETURN NEW;
  END IF;

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot ban members';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot ban the server owner';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'BAN_MEMBERS')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Ban Members permission';
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot ban a member at or above your highest role';
  END IF;

  NEW.banned_by := v_uid;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_server_member_timeout_column()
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
  v_target_is_owner boolean;
BEGIN
  IF NEW.timed_out_until IS NOT DISTINCT FROM OLD.timed_out_until THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  IF NEW.user_id = v_uid THEN
    RAISE EXCEPTION 'Cannot modify your own timeout';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    RETURN NEW;
  END IF;

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot timeout other members';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'TIMEOUT_MEMBERS')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Timeout Members permission';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) INTO v_target_is_owner;
  IF v_target_is_owner THEN
    RAISE EXCEPTION 'Cannot timeout the server owner';
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot timeout a member at or above your highest role';
  END IF;

  RETURN NEW;
END;
$function$;

DROP POLICY IF EXISTS "Manage roles with permission" ON public.roles;
CREATE POLICY "Manage roles with permission" ON public.roles
  FOR ALL TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.servers s WHERE s.id = roles.server_id AND s.owner_id = (SELECT auth.uid()))
    OR (
      private.has_server_permission(server_id, 'MANAGE_ROLES')
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.servers s WHERE s.id = roles.server_id AND s.owner_id = (SELECT auth.uid()))
    OR (
      private.has_server_permission(server_id, 'MANAGE_ROLES')
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Manage member roles with permission" ON public.member_roles;
CREATE POLICY "Manage member roles with permission" ON public.member_roles
  FOR ALL TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.servers s WHERE s.id = member_roles.server_id AND s.owner_id = (SELECT auth.uid()))
    OR (
      private.has_server_permission(server_id, 'MANAGE_ROLES')
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.servers s WHERE s.id = member_roles.server_id AND s.owner_id = (SELECT auth.uid()))
    OR (
      private.has_server_permission(server_id, 'MANAGE_ROLES')
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Members can insert server emojis" ON public.server_emojis;
CREATE POLICY "Members can insert server emojis" ON public.server_emojis
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND (
      EXISTS (SELECT 1 FROM public.servers s WHERE s.id = server_emojis.server_id AND s.owner_id = (SELECT auth.uid()))
      OR (
        (private.has_server_permission(server_id, 'MANAGE_EMOJIS') OR private.has_server_permission(server_id, 'ADMINISTRATOR'))
        AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
      )
    )
  );

DROP POLICY IF EXISTS "Members can update server emojis" ON public.server_emojis;
CREATE POLICY "Members can update server emojis" ON public.server_emojis
  FOR UPDATE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.servers s WHERE s.id = server_emojis.server_id AND s.owner_id = (SELECT auth.uid()))
    OR (
      (private.has_server_permission(server_id, 'MANAGE_EMOJIS') OR private.has_server_permission(server_id, 'ADMINISTRATOR'))
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.servers s WHERE s.id = server_emojis.server_id AND s.owner_id = (SELECT auth.uid()))
    OR (
      (private.has_server_permission(server_id, 'MANAGE_EMOJIS') OR private.has_server_permission(server_id, 'ADMINISTRATOR'))
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Members can delete server emojis" ON public.server_emojis;
CREATE POLICY "Members can delete server emojis" ON public.server_emojis
  FOR DELETE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.servers s WHERE s.id = server_emojis.server_id AND s.owner_id = (SELECT auth.uid()))
    OR (
      (private.has_server_permission(server_id, 'MANAGE_EMOJIS') OR private.has_server_permission(server_id, 'ADMINISTRATOR'))
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "stickers_insert" ON public.server_stickers;
CREATE POLICY "stickers_insert" ON public.server_stickers
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND private.is_server_member(server_id)
    AND (
      EXISTS (SELECT 1 FROM public.servers s WHERE s.id = server_stickers.server_id AND s.owner_id = (SELECT auth.uid()))
      OR (
        (private.has_server_permission(server_id, 'MANAGE_EMOJIS') OR private.has_server_permission(server_id, 'ADMINISTRATOR'))
        AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
      )
    )
  );

DROP POLICY IF EXISTS "stickers_delete" ON public.server_stickers;
CREATE POLICY "stickers_delete" ON public.server_stickers
  FOR DELETE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.servers s WHERE s.id = server_stickers.server_id AND s.owner_id = (SELECT auth.uid()))
    OR (
      (private.has_server_permission(server_id, 'MANAGE_EMOJIS') OR private.has_server_permission(server_id, 'ADMINISTRATOR'))
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );
