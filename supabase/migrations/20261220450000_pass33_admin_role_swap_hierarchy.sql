-- Administrators still need Manage Roles, but role reorder must honor
-- hierarchy. Only the server owner may swap roles at or above their rank.
-- role_create_bypass stays on so the unique-position swap itself can land.

CREATE OR REPLACE FUNCTION public.swap_server_role_positions(p_role_a uuid, p_role_b uuid)
RETURNS SETOF roles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_a public.roles;
  v_b public.roles;
  v_actor_pos int;
  v_is_owner boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_role_a IS NULL OR p_role_b IS NULL OR p_role_a = p_role_b THEN
    RAISE EXCEPTION 'invalid roles';
  END IF;

  SELECT * INTO v_a FROM public.roles WHERE id = p_role_a;
  SELECT * INTO v_b FROM public.roles WHERE id = p_role_b;
  IF v_a.id IS NULL OR v_b.id IS NULL OR v_a.server_id IS DISTINCT FROM v_b.server_id THEN
    RAISE EXCEPTION 'invalid roles';
  END IF;
  IF v_a.is_default OR v_b.is_default THEN
    RAISE EXCEPTION 'The @everyone role cannot be reordered';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s WHERE s.id = v_a.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    IF private.member_is_timed_out(v_a.server_id, v_uid) THEN
      RAISE EXCEPTION 'Timed-out members cannot reorder roles';
    END IF;
    IF NOT private.has_server_permission_for(v_a.server_id, v_uid, 'MANAGE_ROLES')
       AND NOT private.has_server_permission_for(v_a.server_id, v_uid, 'ADMINISTRATOR') THEN
      RAISE EXCEPTION 'Missing Manage Roles permission';
    END IF;
    v_actor_pos := private.member_top_role_position(v_a.server_id, v_uid);
    IF v_actor_pos <= v_a.position OR v_actor_pos <= v_b.position THEN
      RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
    END IF;
  END IF;

  SET CONSTRAINTS roles_server_id_position_key DEFERRED;
  PERFORM set_config('app.role_create_bypass', '1', true);
  UPDATE public.roles SET position = v_b.position WHERE id = v_a.id;
  UPDATE public.roles SET position = v_a.position WHERE id = v_b.id;

  RETURN QUERY
  SELECT * FROM public.roles WHERE id IN (v_a.id, v_b.id);
END;
$$;

REVOKE ALL ON FUNCTION public.swap_server_role_positions(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.swap_server_role_positions(uuid, uuid) TO authenticated, service_role;
