-- Pass 25b: preserve explicit overrides when unsyncing a channel, allow keeping
-- existing role permissions on UPDATE, and add atomic create_server_role RPC.

-- 1. Only copy category overrides when leaving sync if caller didn't supply new ones.
CREATE OR REPLACE FUNCTION public.enforce_channel_server_and_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cat_overrides jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.server_id IS DISTINCT FROM OLD.server_id THEN
      RAISE EXCEPTION 'Cannot move a channel to another server';
    END IF;

    IF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NOT NULL
       AND (
         NEW.category_id IS DISTINCT FROM OLD.category_id
         OR COALESCE(NEW.permissions_synced, false) IS DISTINCT FROM true
       )
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = OLD.category_id;
      IF v_cat_overrides IS NOT NULL THEN
        NEW.permission_overrides := v_cat_overrides;
        NEW.permissions_synced := false;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- 2. In enforce_role_hierarchy, allow keeping already-granted permissions on UPDATE
--    and allow create_server_role RPC to shift positions atomically.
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
  IF v_uid IS NULL OR current_setting('app.role_create_bypass', true) = '1' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'roles' THEN
    IF TG_OP = 'UPDATE'
       AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.server_id IS DISTINCT FROM OLD.server_id) THEN
      RAISE EXCEPTION 'Cannot move a role';
    END IF;
    v_server_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.server_id ELSE OLD.server_id END;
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
           AND NOT (TG_OP = 'UPDATE' AND private.jsonb_flag(OLD.permissions, v_key))
           AND NOT private.has_server_permission_for(v_server_id, v_uid, v_key) THEN
          RAISE EXCEPTION 'Cannot grant permission you do not have: %', v_key;
        END IF;
      END LOOP;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'member_roles rows cannot be updated';
  END IF;
  v_server_id := COALESCE(NEW.server_id, OLD.server_id);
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

-- 3. Atomic create_server_role RPC so non-owners with MANAGE_ROLES can create roles.
CREATE OR REPLACE FUNCTION public.create_server_role(
  p_server_id uuid,
  p_name text,
  p_color text DEFAULT '#99aab5',
  p_permissions jsonb DEFAULT '{}'::jsonb,
  p_hoist boolean DEFAULT false
)
 RETURNS public.roles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_is_admin boolean;
  v_default_pos int;
  v_new_pos int;
  v_key text;
  v_created public.roles;
  v_clean_name text := NULLIF(left(btrim(COALESCE(p_name, '')), 64), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF v_clean_name IS NULL THEN
    RAISE EXCEPTION 'Role name is required';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    IF private.member_is_timed_out(p_server_id, v_uid) THEN
      RAISE EXCEPTION 'Timed-out members cannot create roles';
    END IF;
    IF NOT private.has_server_permission_for(p_server_id, v_uid, 'MANAGE_ROLES') THEN
      RAISE EXCEPTION 'Missing Manage Roles permission';
    END IF;
  END IF;

  v_is_admin := v_is_owner OR private.has_server_permission_for(p_server_id, v_uid, 'ADMINISTRATOR');
  IF NOT v_is_admin AND p_permissions IS NOT NULL THEN
    FOR v_key IN SELECT jsonb_object_keys(p_permissions)
    LOOP
      IF private.jsonb_flag(p_permissions, v_key)
         AND NOT private.has_server_permission_for(p_server_id, v_uid, v_key) THEN
        RAISE EXCEPTION 'Cannot grant permission you do not have: %', v_key;
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(MAX(r.position), -1) INTO v_default_pos
  FROM public.roles r
  WHERE r.server_id = p_server_id AND r.is_default;
  v_new_pos := v_default_pos + 1;

  PERFORM set_config('app.role_create_bypass', '1', true);
  UPDATE public.roles
  SET position = position + 1
  WHERE server_id = p_server_id AND position >= v_new_pos;

  INSERT INTO public.roles (server_id, name, color, position, hoist, permissions, is_default)
  VALUES (p_server_id, v_clean_name, COALESCE(p_color, '#99aab5'), v_new_pos, COALESCE(p_hoist, false), COALESCE(p_permissions, '{}'::jsonb), false)
  RETURNING * INTO v_created;

  RETURN v_created;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_server_role(uuid, text, text, jsonb, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_server_role(uuid, text, text, jsonb, boolean) TO authenticated;
