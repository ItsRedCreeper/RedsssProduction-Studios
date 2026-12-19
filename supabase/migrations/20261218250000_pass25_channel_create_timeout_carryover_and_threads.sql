-- Pass 25: fix MANAGE_CHANNELS INSERT ... RETURNING regression, timeout carryover
-- across leave/rejoin, unban timeout & hierarchy check, remaining timed-out mod
-- policies, archived thread replies & nested threads, revoke direct dm_conversations
-- INSERT, and channel-scoped threads_update MANAGE_MESSAGES.

-- ============================================================================
-- 1. Fix MANAGE_CHANNELS INSERT ... RETURNING via row-column VIEW_CHANNEL check
-- ============================================================================
CREATE OR REPLACE FUNCTION private.view_allowed_from_channel_row(
  p_server_id uuid,
  p_category_id uuid,
  p_permissions_synced boolean,
  p_permission_overrides jsonb
)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides jsonb;
  v_view boolean;
  v_ov boolean;
  v_role_id uuid;
  v_any_deny boolean := false;
  v_any_allow boolean := false;
BEGIN
  IF v_uid IS NULL OR p_server_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) THEN
    RETURN true;
  END IF;

  IF NOT private.is_server_member_for(p_server_id, v_uid) THEN
    RETURN false;
  END IF;

  IF private.has_server_permission_for(p_server_id, v_uid, 'ADMINISTRATOR') THEN
    RETURN true;
  END IF;

  IF COALESCE(p_permissions_synced, false) AND p_category_id IS NOT NULL THEN
    SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
    INTO v_overrides
    FROM public.channel_categories cat
    WHERE cat.id = p_category_id AND cat.server_id = p_server_id;
    IF v_overrides IS NULL THEN
      v_overrides := COALESCE(p_permission_overrides, '{}'::jsonb);
    END IF;
  ELSE
    v_overrides := COALESCE(p_permission_overrides, '{}'::jsonb);
  END IF;

  v_view := private.has_server_permission_for(p_server_id, v_uid, 'VIEW_CHANNEL');
  v_ov := private.override_flag(v_overrides, '@everyone', 'VIEW_CHANNEL');
  IF v_ov IS NOT NULL THEN
    v_view := v_ov;
  END IF;

  FOR v_role_id IN
    SELECT mr.role_id
    FROM public.member_roles mr
    JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
    WHERE mr.server_id = p_server_id AND mr.user_id = v_uid
    ORDER BY r.position ASC
  LOOP
    v_ov := private.override_flag(v_overrides, v_role_id::text, 'VIEW_CHANNEL');
    IF v_ov IS FALSE THEN v_any_deny := true; END IF;
    IF v_ov IS TRUE THEN v_any_allow := true; END IF;
  END LOOP;
  IF v_any_deny THEN v_view := false; END IF;
  IF v_any_allow THEN v_view := true; END IF;

  v_ov := private.override_flag(v_overrides, 'user:' || v_uid::text, 'VIEW_CHANNEL');
  IF v_ov IS NOT NULL THEN
    v_view := v_ov;
  END IF;

  RETURN COALESCE(v_view, false);
END;
$function$;

DROP POLICY IF EXISTS "Members can view channels" ON public.channels;
CREATE POLICY "Members can view channels" ON public.channels
  FOR SELECT TO authenticated
  USING (
    private.is_server_member(server_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = channels.server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      OR private.view_allowed_from_channel_row(
        server_id,
        category_id,
        permissions_synced,
        permission_overrides
      )
    )
  );

-- ============================================================================
-- 2. Timeout carryover across leave & rejoin
-- ============================================================================
CREATE TABLE IF NOT EXISTS private.timeout_carryover (
  server_id uuid NOT NULL REFERENCES public.servers(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  until timestamptz NOT NULL,
  PRIMARY KEY (server_id, user_id)
);

CREATE OR REPLACE FUNCTION private.save_timeout_carryover()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.timed_out_until IS NULL OR OLD.timed_out_until <= now() THEN
    RETURN OLD;
  END IF;
  -- Skip when server is being deleted or service role is purging a profile.
  IF NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = OLD.server_id) THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.user_id) THEN
    RETURN OLD;
  END IF;

  INSERT INTO private.timeout_carryover (server_id, user_id, until)
  VALUES (OLD.server_id, OLD.user_id, OLD.timed_out_until)
  ON CONFLICT (server_id, user_id) DO UPDATE
    SET until = GREATEST(private.timeout_carryover.until, excluded.until);

  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION private.restore_timeout_carryover()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_until timestamptz;
BEGIN
  SELECT c.until INTO v_until
  FROM private.timeout_carryover c
  WHERE c.server_id = NEW.server_id AND c.user_id = NEW.user_id;

  IF v_until IS NOT NULL THEN
    IF v_until > now() THEN
      NEW.timed_out_until := GREATEST(COALESCE(NEW.timed_out_until, '-infinity'::timestamptz), v_until);
    END IF;
    DELETE FROM private.timeout_carryover
    WHERE server_id = NEW.server_id AND user_id = NEW.user_id;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_save_timeout_carryover ON public.server_members;
CREATE TRIGGER trg_save_timeout_carryover
  BEFORE DELETE ON public.server_members
  FOR EACH ROW
  EXECUTE FUNCTION private.save_timeout_carryover();

DROP TRIGGER IF EXISTS trg_restore_timeout_carryover ON public.server_members;
CREATE TRIGGER trg_restore_timeout_carryover
  BEFORE INSERT ON public.server_members
  FOR EACH ROW
  EXECUTE FUNCTION private.restore_timeout_carryover();

-- ============================================================================
-- 3. Enforce timeout & role hierarchy on unban (server_bans DELETE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_unban_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_pos integer;
  v_banner_pos integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN OLD;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = OLD.server_id) THEN
    RETURN OLD;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = v_uid
  ) THEN
    RETURN OLD;
  END IF;

  IF private.member_is_timed_out(OLD.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot unban members';
  END IF;

  IF NOT (
    private.has_server_permission(OLD.server_id, 'BAN_MEMBERS')
    OR private.has_server_permission(OLD.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Ban Members permission';
  END IF;

  IF OLD.banned_by IS NOT NULL
     AND OLD.banned_by IS DISTINCT FROM v_uid
     AND NOT private.has_server_permission(OLD.server_id, 'ADMINISTRATOR') THEN
    IF EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = OLD.server_id AND s.owner_id = OLD.banned_by
    ) THEN
      RAISE EXCEPTION 'Cannot lift a ban placed by the server owner';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.server_members sm
      WHERE sm.server_id = OLD.server_id AND sm.user_id = OLD.banned_by
    ) THEN
      v_actor_pos := private.member_top_role_position(OLD.server_id, v_uid);
      v_banner_pos := private.member_top_role_position(OLD.server_id, OLD.banned_by);
      IF v_actor_pos <= v_banner_pos THEN
        RAISE EXCEPTION 'Cannot lift a ban placed by a member at or above your highest role';
      END IF;
    END IF;
  END IF;

  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_unban_hierarchy ON public.server_bans;
CREATE TRIGGER trg_enforce_unban_hierarchy
  BEFORE DELETE ON public.server_bans
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_unban_hierarchy();

-- ============================================================================
-- 4. Block timed-out moderators on servers, automod, audit log, and invites delete
-- ============================================================================
DROP POLICY IF EXISTS "Managers can update servers" ON public.servers;
CREATE POLICY "Managers can update servers" ON public.servers
  FOR UPDATE TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    OR (
      (
        private.has_server_permission(id, 'MANAGE_SERVER')
        OR private.has_server_permission(id, 'ADMINISTRATOR')
      )
      AND NOT private.member_is_timed_out(id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    OR (
      (
        private.has_server_permission(id, 'MANAGE_SERVER')
        OR private.has_server_permission(id, 'ADMINISTRATOR')
      )
      AND NOT private.member_is_timed_out(id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "automod_write" ON public.server_automod_rules;
CREATE POLICY "automod_write" ON public.server_automod_rules
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_automod_rules.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'MANAGE_SERVER')
        OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_automod_rules.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'MANAGE_SERVER')
        OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "audit_insert_members" ON public.server_audit_log;
CREATE POLICY "audit_insert_members" ON public.server_audit_log
  FOR INSERT TO authenticated
  WITH CHECK (
    actor_id = (SELECT auth.uid())
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = server_audit_log.server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR (
        (
          private.has_server_permission(server_id, 'MANAGE_SERVER')
          OR private.has_server_permission(server_id, 'ADMINISTRATOR')
        )
        AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
      )
    )
  );

DROP POLICY IF EXISTS "Owners can delete invites" ON public.invites;
CREATE POLICY "Owners can delete invites" ON public.invites
  FOR DELETE TO authenticated
  USING (
    creator_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = invites.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'MANAGE_SERVER')
        OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

-- ============================================================================
-- 5. Reject replies to archived threads & nested threads + channel-scoped update
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_message_thread_channel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_archived boolean;
BEGIN
  IF NEW.thread_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT t.server_id, COALESCE(t.archived, false)
  INTO v_server_id, v_archived
  FROM public.channel_threads t
  WHERE t.id = NEW.thread_id AND t.channel_id = NEW.channel_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Thread does not belong to this channel';
  END IF;

  IF TG_OP = 'INSERT' AND v_archived AND v_uid IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = v_server_id AND s.owner_id = v_uid
    )
    AND NOT private.has_channel_permission_for(v_uid, NEW.channel_id, 'MANAGE_MESSAGES') THEN
      RAISE EXCEPTION 'Cannot reply to an archived thread';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP POLICY IF EXISTS "threads_insert" ON public.channel_threads;
CREATE POLICY "threads_insert" ON public.channel_threads
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = creator_id
    AND EXISTS (
      SELECT 1 FROM public.channels c
      WHERE c.id = channel_threads.channel_id
        AND c.server_id = channel_threads.server_id
    )
    AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
    AND private.has_channel_permission(channel_id, 'SEND_MESSAGES')
    AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    AND starter_message_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = channel_threads.starter_message_id
        AND m.channel_id = channel_threads.channel_id
        AND m.thread_id IS NULL
    )
    AND char_length(COALESCE(name, '')) <= 100
  );

DROP POLICY IF EXISTS "threads_update" ON public.channel_threads;
CREATE POLICY "threads_update" ON public.channel_threads
  FOR UPDATE TO authenticated
  USING (
    private.is_server_member(server_id)
    AND (
      creator_id = (SELECT auth.uid())
      OR private.has_channel_permission(channel_id, 'MANAGE_MESSAGES')
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    )
  )
  WITH CHECK (
    private.is_server_member(server_id)
    AND EXISTS (
      SELECT 1 FROM public.channels c
      WHERE c.id = channel_threads.channel_id
        AND c.server_id = channel_threads.server_id
    )
    AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
    AND (
      creator_id = (SELECT auth.uid())
      OR private.has_channel_permission(channel_id, 'MANAGE_MESSAGES')
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    )
  );

-- ============================================================================
-- 6. Revoke direct INSERT on dm_conversations (all creation goes via RPCs)
-- ============================================================================
DROP POLICY IF EXISTS "Authenticated can create conversations" ON public.dm_conversations;
REVOKE INSERT ON public.dm_conversations FROM authenticated, anon;
