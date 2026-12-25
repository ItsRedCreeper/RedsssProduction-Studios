-- Pass 35: channel delete scope, empty private categories, ownership transfer
-- timeouts, pending Google identity deletes, ghost call reclaim, and stale
-- Offline heartbeats.

DROP POLICY IF EXISTS "Manage channels delete" ON public.channels;
CREATE POLICY "Manage channels delete"
  ON public.channels
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channels.server_id
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    OR (
      private.has_server_permission(server_id, 'MANAGE_CHANNELS')
      AND private.has_channel_permission(id, 'MANAGE_CHANNELS')
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Members can view categories" ON public.channel_categories;
CREATE POLICY "Members can view categories"
  ON public.channel_categories
  FOR SELECT
  TO authenticated
  USING (
    private.is_server_member(server_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = channel_categories.server_id
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      OR EXISTS (
        SELECT 1
        FROM public.channels c
        WHERE c.category_id = channel_categories.id
          AND private.has_channel_permission(c.id, 'VIEW_CHANNEL')
      )
      OR (
        private.has_server_permission(server_id, 'MANAGE_CHANNELS')
        AND NOT private.category_has_channels(channel_categories.id)
        AND private.view_allowed_from_channel_row(
          server_id,
          id,
          true,
          COALESCE(permission_overrides, '{}'::jsonb)
        )
      )
    )
  );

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

  IF current_setting('app.allow_owner_transfer', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  IF NEW.timed_out_until IS NOT NULL
     AND NEW.timed_out_until > now() + interval '7 days' THEN
    NEW.timed_out_until := now() + interval '7 days';
  END IF;

  IF NEW.user_id = v_uid THEN
    RAISE EXCEPTION 'Cannot modify your own timeout';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) INTO v_target_is_owner;
  IF v_target_is_owner THEN
    RAISE EXCEPTION 'Cannot timeout the server owner';
  END IF;

  IF NEW.timed_out_until IS NOT NULL
     AND private.has_server_permission_for(NEW.server_id, NEW.user_id, 'ADMINISTRATOR') THEN
    RAISE EXCEPTION 'Cannot timeout an administrator';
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

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot timeout a member at or above your highest role';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.transfer_server_ownership(
  p_server_id uuid,
  p_new_owner_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_new_owner_id IS NULL OR p_new_owner_id = v_uid THEN
    RAISE EXCEPTION 'invalid new owner';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not server owner';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = p_server_id AND sm.user_id = p_new_owner_id
  ) THEN
    RAISE EXCEPTION 'new owner must be a member';
  END IF;

  PERFORM set_config('app.allow_owner_transfer', 'on', true);

  UPDATE public.server_members
  SET timed_out_until = NULL
  WHERE server_id = p_server_id
    AND user_id = p_new_owner_id
    AND timed_out_until IS NOT NULL;

  DELETE FROM private.timeout_carryover
  WHERE server_id = p_server_id
    AND user_id = p_new_owner_id;

  UPDATE public.servers
  SET owner_id = p_new_owner_id
  WHERE id = p_server_id AND owner_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'transfer failed';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION private.enforce_pending_google_identity_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF current_setting('app.cancel_pending_google_link', true) = '1' THEN
    RETURN OLD;
  END IF;
  IF private.user_has_pending_google_link(OLD.user_id) THEN
    RAISE EXCEPTION 'Confirm Google account link first'
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$function$;

DROP FUNCTION IF EXISTS public.ensure_dm_call_session(uuid, boolean);
CREATE OR REPLACE FUNCTION public.ensure_dm_call_session(
  p_conversation_id uuid,
  p_with_video boolean DEFAULT false,
  p_force_reclaim boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
  v_group boolean;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_conversation_id IS NULL THEN
    RAISE EXCEPTION 'invalid conversation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dm_participants p
    WHERE p.conversation_id = p_conversation_id
      AND p.user_id = me
      AND COALESCE(p.hidden, false) = false
  ) THEN
    RAISE EXCEPTION 'not a visible participant';
  END IF;

  SELECT COALESCE(d.is_group, false) INTO v_group
  FROM public.dm_conversations d
  WHERE d.id = p_conversation_id;

  IF NOT COALESCE(v_group, false)
     AND public.dm_conversation_peer_blocked_or_ignored(p_conversation_id) THEN
    RAISE EXCEPTION 'blocked';
  END IF;

  INSERT INTO public.dm_call_sessions (
    conversation_id, started_by, with_video, created_at, updated_at
  ) VALUES (
    p_conversation_id, me, COALESCE(p_with_video, false),
    timezone('utc', now()), timezone('utc', now())
  )
  ON CONFLICT (conversation_id) DO UPDATE
    SET with_video = CASE
          WHEN public.dm_call_sessions.with_video OR EXCLUDED.with_video THEN true
          ELSE false
        END,
        updated_at = timezone('utc', now());

  IF NOT COALESCE(v_group, false)
     AND EXISTS (
       SELECT 1
       FROM public.dm_call_sessions s
       WHERE s.conversation_id = p_conversation_id
         AND s.started_by IS DISTINCT FROM me
     )
     AND (
       COALESCE(p_force_reclaim, false)
       OR NOT EXISTS (
         SELECT 1
         FROM public.dm_call_participants cp
         WHERE cp.conversation_id = p_conversation_id
           AND cp.user_id <> me
           AND COALESCE(cp.updated_at, cp.joined_at)
             > timezone('utc', now()) - interval '50 seconds'
       )
     ) THEN
    PERFORM set_config('app.dm_call_reclaim', '1', true);
    UPDATE public.dm_call_sessions
    SET started_by = me,
        created_at = timezone('utc', now()),
        updated_at = timezone('utc', now())
    WHERE conversation_id = p_conversation_id;
    DELETE FROM public.dm_call_participants
    WHERE conversation_id = p_conversation_id
      AND user_id <> me
      AND (
        COALESCE(p_force_reclaim, false)
        OR COALESCE(updated_at, joined_at)
          <= timezone('utc', now()) - interval '50 seconds'
      );
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.ensure_dm_call_session(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_dm_call_session(uuid, boolean, boolean) TO authenticated;

DROP FUNCTION IF EXISTS public.heartbeat_presence(text, text);
CREATE OR REPLACE FUNCTION public.heartbeat_presence(
  p_status text,
  p_manual_status text DEFAULT NULL::text,
  p_leave boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  next_manual text;
  current_manual text;
  effective_manual text;
  next_status text;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('online', 'idle', 'dnd', 'offline') THEN
    RAISE EXCEPTION 'Invalid status';
  END IF;

  IF p_manual_status IS NOT NULL THEN
    IF p_manual_status NOT IN ('online', 'idle', 'dnd', 'offline') THEN
      RAISE EXCEPTION 'Invalid manual status';
    END IF;
    next_manual := p_manual_status;
  END IF;

  SELECT p.manual_status INTO current_manual
  FROM public.profiles p
  WHERE p.id = uid;

  effective_manual := COALESCE(next_manual, current_manual, 'online');

  next_status := CASE
    WHEN COALESCE(p_leave, false) THEN 'offline'
    WHEN effective_manual = 'offline' THEN 'offline'
    WHEN effective_manual = 'dnd' THEN 'dnd'
    WHEN effective_manual = 'idle' THEN 'idle'
    WHEN p_status = 'offline' THEN 'online'
    ELSE p_status
  END;

  UPDATE public.profiles
  SET
    status = next_status,
    last_seen_at = now(),
    manual_status = COALESCE(next_manual, manual_status)
  WHERE id = uid;
END;
$function$;

REVOKE ALL ON FUNCTION public.heartbeat_presence(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.heartbeat_presence(text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat_presence(text, text, boolean) TO service_role;
