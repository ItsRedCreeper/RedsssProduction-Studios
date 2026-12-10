-- Pass 6 follow-up: allow join/leave default-role self-service under hierarchy trigger.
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
  v_is_default boolean;
  v_actor_pos integer;
  v_is_owner boolean;
  v_target_user uuid;
BEGIN
  -- Internal/bootstrap paths without a session (service role) skip.
  IF v_uid IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'roles' THEN
    v_server_id := COALESCE(NEW.server_id, OLD.server_id);
    v_role_id := COALESCE(NEW.id, OLD.id);
    v_role_pos := COALESCE(NEW.position, OLD.position);
    v_is_default := COALESCE(NEW.is_default, OLD.is_default, false);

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
  END IF;

  -- member_roles
  v_server_id := COALESCE(NEW.server_id, OLD.server_id);
  v_role_id := COALESCE(NEW.role_id, OLD.role_id);
  v_target_user := COALESCE(NEW.user_id, OLD.user_id);

  SELECT r.position, COALESCE(r.is_default, false)
  INTO v_role_pos, v_is_default
  FROM public.roles r
  WHERE r.id = v_role_id AND r.server_id = v_server_id;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Leaving / joining: members may drop their own roles, and attach the default role.
  IF v_target_user = v_uid THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    IF v_is_default AND TG_OP = 'INSERT' THEN
      RETURN NEW;
    END IF;
  END IF;

  v_actor_pos := private.member_top_role_position(v_server_id, v_uid);
  IF v_role_pos IS NULL OR v_actor_pos <= v_role_pos THEN
    RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;
