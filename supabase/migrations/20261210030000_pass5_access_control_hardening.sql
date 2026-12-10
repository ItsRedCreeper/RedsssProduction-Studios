-- Pass 5 follow-up: close DM join, ban-list, preview privacy, voice/thread/invite
-- SELECT leaks, and harden message-attachment storage.

-- ---------------------------------------------------------------------------
-- 1) preview_guest_can_view_channel: honor permissions_synced + category map
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.preview_guest_can_view_channel(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_server_id uuid;
  v_overrides jsonb;
  v_flag boolean;
BEGIN
  SELECT
    c.server_id,
    CASE
      WHEN COALESCE(c.permissions_synced, false) AND c.category_id IS NOT NULL
      THEN COALESCE(cat.permission_overrides, '{}'::jsonb)
      ELSE COALESCE(c.permission_overrides, '{}'::jsonb)
    END
  INTO v_server_id, v_overrides
  FROM public.channels c
  INNER JOIN public.servers s ON s.id = c.server_id AND s.is_public = true
  LEFT JOIN public.channel_categories cat ON cat.id = c.category_id
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN false;
  END IF;

  v_flag := private.override_flag(v_overrides, '@everyone', 'VIEW_CHANNEL');
  IF v_flag IS NOT NULL AND v_flag = false THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$function$;

-- Preview: only categories that still have a guest-visible channel.
CREATE OR REPLACE FUNCTION public.get_public_server_preview(p_server_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_server public.servers%ROWTYPE;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = p_server_id
    AND s.is_public = true;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'server', to_jsonb(v_server),
    'channels', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(c) - 'permission_overrides') || jsonb_build_object('permission_overrides', '{}'::jsonb)
        ORDER BY c.position, c.name
      )
      FROM public.channels c
      WHERE c.server_id = p_server_id
        AND private.preview_guest_can_view_channel(c.id)
    ), '[]'::jsonb),
    'categories', COALESCE((
      SELECT jsonb_agg(to_jsonb(cat) ORDER BY cat.position, cat.name)
      FROM public.channel_categories cat
      WHERE cat.server_id = p_server_id
        AND EXISTS (
          SELECT 1 FROM public.channels c
          WHERE c.server_id = p_server_id
            AND c.category_id = cat.id
            AND private.preview_guest_can_view_channel(c.id)
        )
    ), '[]'::jsonb),
    'members', COALESCE((
      SELECT jsonb_agg(m ORDER BY m.joined_at)
      FROM (
        SELECT
          sm.user_id,
          sm.nickname,
          sm.joined_at,
          COALESCE(p.username, 'Unknown') AS username,
          p.avatar_url,
          CASE
            WHEN COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd') THEN p.status
            ELSE 'offline'
          END AS status
        FROM public.server_members sm
        LEFT JOIN public.profiles p ON p.id = sm.user_id
        WHERE sm.server_id = p_server_id
        ORDER BY sm.joined_at
        LIMIT 40
      ) m
    ), '[]'::jsonb),
    'member_count', (
      SELECT COUNT(*)::int
      FROM public.server_members sm
      WHERE sm.server_id = p_server_id
    )
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2) DM participants: block self-join / 1:1 hijack (definer paths set bypass)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.dm_participants_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_group boolean;
  v_count integer;
BEGIN
  IF current_setting('app.dm_bypass', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT COALESCE(d.is_group, false)
  INTO v_is_group
  FROM public.dm_conversations d
  WHERE d.id = NEW.conversation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found';
  END IF;

  SELECT COUNT(*)::int INTO v_count
  FROM public.dm_participants p
  WHERE p.conversation_id = NEW.conversation_id;

  -- Adding someone else
  IF NEW.user_id IS DISTINCT FROM v_uid THEN
    IF NOT public.is_dm_participant(NEW.conversation_id) THEN
      RAISE EXCEPTION 'Not a DM participant';
    END IF;
    IF v_is_group THEN
      RETURN NEW;
    END IF;
    -- Brand-new 1:1: allow the second seat only while you are the sole member.
    IF v_count = 1 THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot add members to a 1:1 DM';
  END IF;

  -- Self-insert: only as the first member of a brand-new conversation.
  IF v_count = 0 THEN
    RETURN NEW;
  END IF;

  -- Already seated (idempotent) is fine; joining an existing thread is not.
  IF public.is_dm_participant(NEW.conversation_id) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cannot join this DM';
END;
$function$;

DROP TRIGGER IF EXISTS trg_dm_participants_insert_guard ON public.dm_participants;
CREATE TRIGGER trg_dm_participants_insert_guard
  BEFORE INSERT ON public.dm_participants
  FOR EACH ROW
  EXECUTE FUNCTION private.dm_participants_insert_guard();

-- Private ensure_dm must bypass the guard (inserts both sides).
CREATE OR REPLACE FUNCTION private.ensure_dm_conversation(a uuid, b uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  convo_id uuid;
BEGIN
  IF a IS NULL OR b IS NULL OR a = b THEN
    RAISE EXCEPTION 'invalid dm participants';
  END IF;

  IF public.are_users_blocked(a, b) THEN
    RAISE EXCEPTION 'cannot message blocked user';
  END IF;

  SELECT p1.conversation_id INTO convo_id
  FROM public.dm_participants p1
  JOIN public.dm_participants p2
    ON p1.conversation_id = p2.conversation_id
  JOIN public.dm_conversations d ON d.id = p1.conversation_id
  WHERE p1.user_id = a AND p2.user_id = b
    AND COALESCE(d.is_group, false) = false
  LIMIT 1;

  IF convo_id IS NOT NULL THEN
    RETURN convo_id;
  END IF;

  PERFORM set_config('app.dm_bypass', '1', true);

  INSERT INTO public.dm_conversations DEFAULT VALUES
  RETURNING id INTO convo_id;

  INSERT INTO public.dm_participants (conversation_id, user_id)
  VALUES (convo_id, a), (convo_id, b);

  PERFORM set_config('app.dm_bypass', '0', true);
  RETURN convo_id;
END;
$function$;

-- Tighten INSERT policy: self OR existing participant adding to a group / seeding 1:1.
DROP POLICY IF EXISTS "Users can join or invite to dm" ON public.dm_participants;
CREATE POLICY "Users can join or invite to dm"
  ON public.dm_participants
  FOR INSERT
  WITH CHECK (
    (
      user_id = (SELECT auth.uid())
    )
    OR (
      public.is_dm_participant(conversation_id)
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = conversation_id AND COALESCE(d.is_group, false) = true
        )
        OR (
          SELECT COUNT(*) FROM public.dm_participants p
          WHERE p.conversation_id = conversation_id
        ) = 1
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 3) server_bans: require BAN_MEMBERS (or owner)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "server_bans_insert_mods" ON public.server_bans;
DROP POLICY IF EXISTS "server_bans_delete_mods" ON public.server_bans;
DROP POLICY IF EXISTS "server_bans_select_members" ON public.server_bans;

CREATE POLICY "server_bans_insert_mods"
  ON public.server_bans
  FOR INSERT
  WITH CHECK (
    (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_bans.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'BAN_MEMBERS')
  );

CREATE POLICY "server_bans_delete_mods"
  ON public.server_bans
  FOR DELETE
  USING (
    (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_bans.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'BAN_MEMBERS')
  );

CREATE POLICY "server_bans_select_members"
  ON public.server_bans
  FOR SELECT
  USING (
    (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_bans.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'BAN_MEMBERS')
  );

-- ---------------------------------------------------------------------------
-- 4) voice_states / channel_threads / invites SELECT → View Channel / perms
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can view voice states" ON public.voice_states;
CREATE POLICY "Members can view voice states"
  ON public.voice_states
  FOR SELECT
  USING (
    private.is_server_member(server_id)
    AND (
      private.has_server_permission(server_id, 'ADMINISTRATOR')
      OR private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
      OR (SELECT auth.uid()) = user_id
    )
  );

DROP POLICY IF EXISTS "threads_select" ON public.channel_threads;
CREATE POLICY "threads_select"
  ON public.channel_threads
  FOR SELECT
  USING (
    private.is_server_member(server_id)
    AND (
      private.has_server_permission(server_id, 'ADMINISTRATOR')
      OR private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
    )
  );

DROP POLICY IF EXISTS "threads_update" ON public.channel_threads;
CREATE POLICY "threads_update"
  ON public.channel_threads
  FOR UPDATE
  USING (
    private.is_server_member(server_id)
    AND (
      creator_id = (SELECT auth.uid())
      OR private.has_server_permission(server_id, 'MANAGE_MESSAGES')
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    )
  )
  WITH CHECK (
    private.is_server_member(server_id)
    AND (
      creator_id = (SELECT auth.uid())
      OR private.has_server_permission(server_id, 'MANAGE_MESSAGES')
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    )
  );

DROP POLICY IF EXISTS "Members can view invites" ON public.invites;
CREATE POLICY "Members can view invites"
  ON public.invites
  FOR SELECT
  USING (
    creator_id = (SELECT auth.uid())
    OR (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = invites.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'MANAGE_SERVER')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  );

-- ---------------------------------------------------------------------------
-- 5) automod / audit / emoji write gates (membership → real permissions)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "automod_select" ON public.server_automod_rules;
CREATE POLICY "automod_select"
  ON public.server_automod_rules
  FOR SELECT
  USING (
    (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_automod_rules.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'MANAGE_SERVER')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  );

DROP POLICY IF EXISTS "audit_select_members" ON public.server_audit_log;
DROP POLICY IF EXISTS "audit_insert_members" ON public.server_audit_log;

CREATE POLICY "audit_select_members"
  ON public.server_audit_log
  FOR SELECT
  USING (
    (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_audit_log.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'MANAGE_SERVER')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  );

CREATE POLICY "audit_insert_members"
  ON public.server_audit_log
  FOR INSERT
  WITH CHECK (
    actor_id = (SELECT auth.uid())
    AND (
      (EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = server_audit_log.server_id AND s.owner_id = (SELECT auth.uid())
      ))
      OR private.has_server_permission(server_id, 'MANAGE_SERVER')
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    )
  );

DROP POLICY IF EXISTS "Members can insert server emojis" ON public.server_emojis;
DROP POLICY IF EXISTS "Members can update server emojis" ON public.server_emojis;
DROP POLICY IF EXISTS "Members can delete server emojis" ON public.server_emojis;

CREATE POLICY "Members can insert server emojis"
  ON public.server_emojis
  FOR INSERT
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND (
      (EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = server_emojis.server_id AND s.owner_id = (SELECT auth.uid())
      ))
      OR private.has_server_permission(server_id, 'MANAGE_EMOJIS')
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    )
  );

CREATE POLICY "Members can update server emojis"
  ON public.server_emojis
  FOR UPDATE
  USING (
    (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_emojis.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'MANAGE_EMOJIS')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  )
  WITH CHECK (
    (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_emojis.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'MANAGE_EMOJIS')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  );

CREATE POLICY "Members can delete server emojis"
  ON public.server_emojis
  FOR DELETE
  USING (
    (EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_emojis.server_id AND s.owner_id = (SELECT auth.uid())
    ))
    OR private.has_server_permission(server_id, 'MANAGE_EMOJIS')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  );

DROP POLICY IF EXISTS "stickers_insert" ON public.server_stickers;
CREATE POLICY "stickers_insert"
  ON public.server_stickers
  FOR INSERT
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND private.is_server_member(server_id)
    AND (
      (EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = server_stickers.server_id AND s.owner_id = (SELECT auth.uid())
      ))
      OR private.has_server_permission(server_id, 'MANAGE_EMOJIS')
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    )
  );

-- ---------------------------------------------------------------------------
-- 6) Timeout enforcement on message insert
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.enforce_member_timeout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_server_id uuid;
  v_until timestamptz;
BEGIN
  IF NEW.channel_id IS NULL OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = NEW.channel_id;

  IF v_server_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  IF private.has_server_permission_for(v_server_id, NEW.user_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  SELECT sm.timed_out_until INTO v_until
  FROM public.server_members sm
  WHERE sm.server_id = v_server_id AND sm.user_id = NEW.user_id;

  IF v_until IS NOT NULL AND v_until > now() THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_member_timeout ON public.messages;
CREATE TRIGGER trg_enforce_member_timeout
  BEFORE INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_member_timeout();

-- ---------------------------------------------------------------------------
-- 7) Message attachments: no anonymous public reads
-- ---------------------------------------------------------------------------
UPDATE storage.buckets
SET public = false
WHERE id = 'message-attachments';

DROP POLICY IF EXISTS "Public can read message attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated can read message attachments" ON storage.objects;

CREATE POLICY "Authenticated can read message attachments"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (bucket_id = 'message-attachments');
