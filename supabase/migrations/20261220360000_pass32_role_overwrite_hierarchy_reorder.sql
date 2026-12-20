-- Default-role UUID overwrites could bypass @everyone denies. Self role
-- DELETE skipped hierarchy. Role ranks could collide after a partial reorder.

-- Repair duplicate / zero ranks before the unique constraint.
WITH ranked AS (
  SELECT
    id,
    CASE
      WHEN is_default THEN 0
      ELSE row_number() OVER (
        PARTITION BY server_id
        ORDER BY is_default DESC, position ASC, name ASC, id ASC
      ) - 1
    END AS new_pos
  FROM public.roles
)
UPDATE public.roles r
SET position = ranked.new_pos
FROM ranked
WHERE r.id = ranked.id
  AND r.position IS DISTINCT FROM ranked.new_pos;

ALTER TABLE public.roles
  ALTER COLUMN position SET DEFAULT 1;

ALTER TABLE public.roles
  DROP CONSTRAINT IF EXISTS roles_non_default_position_positive;
ALTER TABLE public.roles
  ADD CONSTRAINT roles_non_default_position_positive
  CHECK (is_default OR position > 0);

ALTER TABLE public.roles
  DROP CONSTRAINT IF EXISTS roles_server_id_position_key;
ALTER TABLE public.roles
  ADD CONSTRAINT roles_server_id_position_key
  UNIQUE (server_id, position)
  DEFERRABLE INITIALLY IMMEDIATE;

CREATE OR REPLACE FUNCTION private.has_channel_permission_for(p_user_id uuid, p_channel_id uuid, p_permission text)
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
  view_result boolean;
  ov boolean;
  role_id uuid;
  any_role_deny boolean := false;
  any_role_allow boolean := false;
  any_view_deny boolean := false;
  any_view_allow boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    c.server_id,
    CASE
      WHEN COALESCE(c.permissions_synced, false)
        AND c.category_id IS NOT NULL
        AND cat.id IS NOT NULL
      THEN COALESCE(cat.permission_overrides, '{}'::jsonb)
      ELSE COALESCE(c.permission_overrides, '{}'::jsonb)
    END
  INTO v_server_id, v_overrides
  FROM public.channels c
  LEFT JOIN public.channel_categories cat
    ON cat.id = c.category_id
   AND cat.server_id = c.server_id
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

  IF NOT private.is_server_member_for(v_server_id, p_user_id) THEN
    RETURN false;
  END IF;

  IF private.has_server_permission_for(v_server_id, p_user_id, 'ADMINISTRATOR') THEN
    RETURN true;
  END IF;

  view_result := private.has_server_permission_for(v_server_id, p_user_id, 'VIEW_CHANNEL');
  ov := private.override_flag(v_overrides, '@everyone', 'VIEW_CHANNEL');
  IF ov IS NOT NULL THEN
    view_result := ov;
  END IF;
  FOR role_id IN
    SELECT mr.role_id
    FROM public.member_roles mr
    JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
    WHERE mr.server_id = v_server_id
      AND mr.user_id = p_user_id
      AND NOT COALESCE(r.is_default, false)
    ORDER BY r.position ASC
  LOOP
    ov := private.override_flag(v_overrides, role_id::text, 'VIEW_CHANNEL');
    IF ov IS FALSE THEN any_view_deny := true; END IF;
    IF ov IS TRUE THEN any_view_allow := true; END IF;
  END LOOP;
  IF any_view_deny THEN view_result := false; END IF;
  IF any_view_allow THEN view_result := true; END IF;
  ov := private.override_flag(v_overrides, 'user:' || p_user_id::text, 'VIEW_CHANNEL');
  IF ov IS NOT NULL THEN
    view_result := ov;
  END IF;

  IF p_permission = 'VIEW_CHANNEL' THEN
    RETURN view_result;
  END IF;

  IF NOT view_result THEN
    RETURN false;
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
    JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
    WHERE mr.server_id = v_server_id
      AND mr.user_id = p_user_id
      AND NOT COALESCE(r.is_default, false)
    ORDER BY r.position ASC
  LOOP
    ov := private.override_flag(v_overrides, role_id::text, p_permission);
    IF ov IS FALSE THEN any_role_deny := true; END IF;
    IF ov IS TRUE THEN any_role_allow := true; END IF;
  END LOOP;
  IF any_role_deny THEN result := false; END IF;
  IF any_role_allow THEN result := true; END IF;

  ov := private.override_flag(v_overrides, 'user:' || p_user_id::text, p_permission);
  IF ov IS NOT NULL THEN
    result := ov;
  END IF;

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION private.view_allowed_from_channel_row(
  p_server_id uuid,
  p_category_id uuid,
  p_permissions_synced boolean,
  p_permission_overrides jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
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
    WHERE mr.server_id = p_server_id
      AND mr.user_id = v_uid
      AND NOT COALESCE(r.is_default, false)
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
$$;

CREATE OR REPLACE FUNCTION private.channel_hidden_from_everyone(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
  v_overrides jsonb;
  v_role uuid;
  v_perms jsonb;
  v_view boolean;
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

  v_view := private.jsonb_flag(v_perms, 'VIEW_CHANNEL');
  IF v_role IS NULL THEN
    v_view := true;
  END IF;
  v_ov := private.override_flag(v_overrides, '@everyone', 'VIEW_CHANNEL');
  IF v_ov IS NOT NULL THEN
    v_view := v_ov;
  END IF;
  RETURN NOT COALESCE(v_view, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_channel_override_subset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_overrides jsonb;
  v_entry text;
  v_perm text;
  v_cat_overrides jsonb;
  v_default_role uuid;
BEGIN
  IF v_uid IS NULL OR current_setting('app.category_materialize', true) = '1' THEN
    RETURN NEW;
  END IF;

  v_server_id := NEW.server_id;
  v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);
  SELECT r.id INTO v_default_role
  FROM public.roles r
  WHERE r.server_id = v_server_id AND r.is_default
  LIMIT 1;
  IF v_default_role IS NOT NULL AND v_overrides ? v_default_role::text THEN
    RAISE EXCEPTION 'Use @everyone for default-role channel overwrites';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_uid
  ) THEN
    RETURN NEW;
  END IF;
  IF private.has_server_permission_for(v_server_id, v_uid, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
    RETURN NEW;
  END IF;

  -- Copying a category map is inheritance, not a new grant by this manager.
  IF TG_TABLE_NAME = 'channels'
     AND COALESCE(NEW.permissions_synced, false)
     AND NEW.category_id IS NOT NULL THEN
    SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id
      AND cat.server_id = NEW.server_id;
    IF COALESCE(NEW.permission_overrides, '{}'::jsonb)
       IS NOT DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb) THEN
      RETURN NEW;
    END IF;
  END IF;

  FOR v_entry IN SELECT jsonb_object_keys(v_overrides)
  LOOP
    FOR v_perm IN SELECT jsonb_object_keys(COALESCE(v_overrides -> v_entry, '{}'::jsonb))
    LOOP
      IF jsonb_typeof(v_overrides -> v_entry -> v_perm) IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Overwrite values must be JSON true/false (% / %)', v_entry, v_perm;
      END IF;
      IF private.jsonb_flag(v_overrides -> v_entry, v_perm)
         AND NOT private.has_server_permission_for(v_server_id, v_uid, v_perm) THEN
        RAISE EXCEPTION 'Cannot grant channel overwrite for %', v_perm;
      END IF;
    END LOOP;
  END LOOP;

  RETURN NEW;
END;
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

  IF TG_OP = 'DELETE' AND v_role_pos IS NULL THEN
    RETURN OLD;
  END IF;

  IF EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_uid) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF v_target_user = v_uid AND TG_OP = 'INSERT' AND v_is_default THEN
    RETURN NEW;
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
$$;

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
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_is_admin boolean;
  v_default_pos int;
  v_new_pos int;
  v_actor_pos int;
  v_key text;
  v_created public.roles;
  v_perms jsonb := COALESCE(p_permissions, '{}'::jsonb);
  v_clean_name text := NULLIF(left(btrim(COALESCE(p_name, '')), 64), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF v_clean_name IS NULL THEN
    RAISE EXCEPTION 'Role name is required';
  END IF;
  IF jsonb_typeof(v_perms) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Role permissions must be a JSON object';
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

  SELECT COALESCE(MAX(r.position), -1) INTO v_default_pos
  FROM public.roles r
  WHERE r.server_id = p_server_id AND r.is_default;
  v_new_pos := v_default_pos + 1;

  v_is_admin := v_is_owner OR private.has_server_permission_for(p_server_id, v_uid, 'ADMINISTRATOR');
  IF NOT v_is_admin THEN
    v_actor_pos := private.member_top_role_position(p_server_id, v_uid);
    IF v_actor_pos <= v_default_pos THEN
      RAISE EXCEPTION 'Cannot create a role at or above your highest role';
    END IF;
    FOR v_key IN SELECT jsonb_object_keys(v_perms)
    LOOP
      IF private.jsonb_flag(v_perms, v_key)
         AND NOT private.has_server_permission_for(p_server_id, v_uid, v_key) THEN
        RAISE EXCEPTION 'Cannot grant permission you do not have: %', v_key;
      END IF;
    END LOOP;
  END IF;

  SET CONSTRAINTS roles_server_id_position_key DEFERRED;
  PERFORM set_config('app.role_create_bypass', '1', true);
  UPDATE public.roles
  SET position = position + 1
  WHERE server_id = p_server_id AND position >= v_new_pos;

  INSERT INTO public.roles (server_id, name, color, position, hoist, permissions, is_default)
  VALUES (p_server_id, v_clean_name, COALESCE(p_color, '#99aab5'), v_new_pos, COALESCE(p_hoist, false), v_perms, false)
  RETURNING * INTO v_created;

  RETURN v_created;
END;
$$;

CREATE OR REPLACE FUNCTION public.swap_server_role_positions(
  p_role_a uuid,
  p_role_b uuid
)
RETURNS SETOF public.roles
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
    IF NOT private.has_server_permission_for(v_a.server_id, v_uid, 'ADMINISTRATOR') THEN
      v_actor_pos := private.member_top_role_position(v_a.server_id, v_uid);
      IF v_actor_pos <= v_a.position OR v_actor_pos <= v_b.position THEN
        RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
      END IF;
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
