-- Pass 35: timed-out members could still read invite codes, and unban
-- hierarchy dropped once the original banner left the server.

DROP POLICY IF EXISTS "Members can view invites" ON public.invites;
CREATE POLICY "Members can view invites"
  ON public.invites
  FOR SELECT
  TO authenticated
  USING (
    (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = invites.server_id
          AND s.owner_id = (SELECT auth.uid())
      )
      OR (
        NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
        AND (
          (
            creator_id = (SELECT auth.uid())
            AND (
              private.has_server_permission(server_id, 'CREATE_INVITES')
              OR (
                channel_id IS NOT NULL
                AND private.has_channel_permission(channel_id, 'CREATE_INVITES')
              )
            )
          )
          OR private.has_server_permission(server_id, 'MANAGE_SERVER')
          OR private.has_server_permission(server_id, 'ADMINISTRATOR')
        )
      )
    )
  );

DROP POLICY IF EXISTS "Invite creators can view server invites" ON public.invites;
CREATE POLICY "Invite creators can view server invites"
  ON public.invites
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(is_permanent, false) = true
    AND private.has_server_permission(server_id, 'CREATE_INVITES')
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = invites.server_id
          AND s.owner_id = (SELECT auth.uid())
      )
      OR NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

ALTER TABLE public.server_bans
  ADD COLUMN IF NOT EXISTS banned_by_position integer,
  ADD COLUMN IF NOT EXISTS banned_by_is_owner boolean NOT NULL DEFAULT false;

UPDATE public.server_bans b
SET
  banned_by_position = private.member_top_role_position(b.server_id, b.banned_by),
  banned_by_is_owner = EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = b.server_id AND s.owner_id = b.banned_by
  )
WHERE b.banned_by IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = b.server_id AND sm.user_id = b.banned_by
  );

UPDATE public.server_bans b
SET banned_by_is_owner = true
WHERE b.banned_by IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = b.server_id AND s.owner_id = b.banned_by
  );

CREATE OR REPLACE FUNCTION private.assert_can_modify_ban(
  p_server_id uuid,
  p_banned_by uuid,
  p_action text DEFAULT 'modify'::text,
  p_banned_by_position integer DEFAULT NULL,
  p_banned_by_is_owner boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_pos integer;
  v_banner_pos integer;
BEGIN
  IF v_uid IS NULL OR p_banned_by = v_uid THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) THEN
    RETURN;
  END IF;
  IF private.has_server_permission(p_server_id, 'ADMINISTRATOR') THEN
    RETURN;
  END IF;
  IF p_banned_by IS NULL THEN
    IF COALESCE(p_banned_by_is_owner, false) THEN
      RAISE EXCEPTION 'Cannot % a ban placed by the server owner', p_action;
    END IF;
    IF p_banned_by_position IS NULL THEN
      RAISE EXCEPTION 'Cannot % a ban whose original banner is gone', p_action;
    END IF;
    v_actor_pos := private.member_top_role_position(p_server_id, v_uid);
    IF v_actor_pos <= p_banned_by_position THEN
      RAISE EXCEPTION 'Cannot % a ban placed by a member at or above your highest role', p_action;
    END IF;
    RETURN;
  END IF;
  IF COALESCE(p_banned_by_is_owner, false) OR EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = p_banned_by
  ) THEN
    RAISE EXCEPTION 'Cannot % a ban placed by the server owner', p_action;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = p_server_id AND sm.user_id = p_banned_by
  ) THEN
    v_actor_pos := private.member_top_role_position(p_server_id, v_uid);
    v_banner_pos := private.member_top_role_position(p_server_id, p_banned_by);
    IF v_actor_pos <= v_banner_pos THEN
      RAISE EXCEPTION 'Cannot % a ban placed by a member at or above your highest role', p_action;
    END IF;
    RETURN;
  END IF;
  IF p_banned_by_position IS NULL THEN
    RAISE EXCEPTION 'Cannot % a ban whose original banner is gone', p_action;
  END IF;
  v_actor_pos := private.member_top_role_position(p_server_id, v_uid);
  IF v_actor_pos <= p_banned_by_position THEN
    RAISE EXCEPTION 'Cannot % a ban placed by a member at or above your highest role', p_action;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION private.assert_can_modify_ban(uuid, uuid, text, integer, boolean) FROM PUBLIC, anon, authenticated;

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
    IF TG_OP = 'UPDATE' AND OLD.banned_by IS NOT NULL THEN
      NEW.banned_by := OLD.banned_by;
      NEW.banned_by_position := OLD.banned_by_position;
      NEW.banned_by_is_owner := OLD.banned_by_is_owner;
    ELSIF NEW.banned_by IS NULL THEN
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

  IF TG_OP = 'UPDATE' THEN
    NEW.banned_by := COALESCE(OLD.banned_by, v_uid);
  ELSE
    NEW.banned_by := v_uid;
  END IF;
  NEW.banned_by_position := private.member_top_role_position(
    NEW.server_id,
    NEW.banned_by
  );
  NEW.banned_by_is_owner := EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.banned_by
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_unban_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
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

  PERFORM private.assert_can_modify_ban(
    OLD.server_id,
    OLD.banned_by,
    'lift',
    OLD.banned_by_position,
    OLD.banned_by_is_owner
  );
  RETURN OLD;
END;
$function$;

DROP FUNCTION IF EXISTS private.assert_can_modify_ban(uuid, uuid, text);
