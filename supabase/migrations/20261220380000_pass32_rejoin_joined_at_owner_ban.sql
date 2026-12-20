-- Public rejoin could spoof joined_at and revive old mention/reply rows.
-- The server owner could also ban themselves and lose membership.

CREATE OR REPLACE FUNCTION private.stamp_server_member_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  NEW.joined_at := timezone('utc', now());
  IF auth.uid() IS NOT NULL THEN
    NEW.role_id := NULL;
    NEW.timed_out_until := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_00_stamp_server_member_insert ON public.server_members;
CREATE TRIGGER trg_00_stamp_server_member_insert
  BEFORE INSERT ON public.server_members
  FOR EACH ROW
  EXECUTE FUNCTION private.stamp_server_member_insert();

CREATE OR REPLACE FUNCTION private.clear_server_mention_notifications_on_join()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  DELETE FROM public.notifications n
  WHERE n.user_id = NEW.user_id
    AND n.type IN ('mention', 'reply')
    AND (
      n.meta->>'server_id' = NEW.server_id::text
      OR EXISTS (
        SELECT 1
        FROM public.channels c
        WHERE c.server_id = NEW.server_id
          AND c.id::text = n.meta->>'channel_id'
      )
    );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clear_server_mention_notifications_on_join ON public.server_members;
CREATE TRIGGER trg_clear_server_mention_notifications_on_join
  AFTER INSERT ON public.server_members
  FOR EACH ROW
  EXECUTE FUNCTION private.clear_server_mention_notifications_on_join();

REVOKE INSERT ON TABLE public.server_members FROM anon, authenticated;
GRANT INSERT (server_id, user_id, nickname) ON TABLE public.server_members TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_ban_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
    ELSIF NEW.banned_by IS NULL THEN
      NEW.banned_by := v_uid;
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
      PERFORM private.assert_can_modify_ban(NEW.server_id, OLD.banned_by, 'update');
      NEW.banned_by := COALESCE(OLD.banned_by, v_uid);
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
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_server_ban_effects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF COALESCE(NEW.delete_message_seconds, 0) > 0 THEN
    DELETE FROM public.messages m
    USING public.channels c
    WHERE m.channel_id = c.id
      AND c.server_id = NEW.server_id
      AND m.user_id = NEW.user_id
      AND m.created_at >= now() - make_interval(secs => NEW.delete_message_seconds);
  END IF;

  DELETE FROM public.voice_states
  WHERE server_id = NEW.server_id AND user_id = NEW.user_id;

  DELETE FROM public.invites
  WHERE server_id = NEW.server_id AND creator_id = NEW.user_id;

  PERFORM set_config('app.ban_remove', '1', true);
  DELETE FROM public.server_members
  WHERE server_id = NEW.server_id
    AND user_id = NEW.user_id
    AND user_id <> (
      SELECT s.owner_id FROM public.servers s WHERE s.id = NEW.server_id
    );

  RETURN NEW;
END;
$$;
