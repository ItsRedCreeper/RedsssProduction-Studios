-- Pass 36: honor category-map Manage Channel / Manage Permissions denies,
-- and return full channel overwrite maps only with channel-level Manage Permissions.

CREATE OR REPLACE FUNCTION private.has_category_permission_for(
  p_user_id uuid,
  p_category_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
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

  SELECT cat.server_id, COALESCE(cat.permission_overrides, '{}'::jsonb)
    INTO v_server_id, v_overrides
  FROM public.channel_categories cat
  WHERE cat.id = p_category_id;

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
$function$;

CREATE OR REPLACE FUNCTION private.has_category_permission(
  p_category_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT private.has_category_permission_for(
    (SELECT auth.uid()),
    p_category_id,
    p_permission
  );
$function$;

REVOKE ALL ON FUNCTION private.has_category_permission_for(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.has_category_permission(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.enforce_category_manage_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_overrides_changed boolean := false;
  v_settings_changed boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.permission_overrides, '{}'::jsonb) = '{}'::jsonb THEN
      RETURN NEW;
    END IF;
    v_overrides_changed := true;
  ELSE
    v_overrides_changed :=
      NEW.permission_overrides IS DISTINCT FROM OLD.permission_overrides;
    v_settings_changed :=
      NEW.name IS DISTINCT FROM OLD.name
      OR NEW.position IS DISTINCT FROM OLD.position;
  END IF;

  IF NOT v_overrides_changed AND NOT v_settings_changed THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  IF v_overrides_changed
     AND NOT private.has_category_permission_for(v_uid, NEW.id, 'MANAGE_ROLES') THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this category';
  END IF;
  IF v_settings_changed
     AND NOT private.has_category_permission_for(v_uid, NEW.id, 'MANAGE_CHANNELS') THEN
    RAISE EXCEPTION 'Missing Manage Channel permission for this category';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_category_manage_scope ON public.channel_categories;
CREATE TRIGGER trg_enforce_category_manage_scope
  BEFORE INSERT OR UPDATE ON public.channel_categories
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_category_manage_scope();

DROP POLICY IF EXISTS "Manage categories update" ON public.channel_categories;
CREATE POLICY "Manage categories update"
  ON public.channel_categories
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id
        AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND NOT private.category_has_unviewable_channel(id)
          AND private.view_allowed_from_channel_row(
            server_id,
            id,
            true,
            COALESCE(permission_overrides, '{}'::jsonb)
          )
          AND (
            private.has_category_permission(id, 'MANAGE_CHANNELS')
            OR private.has_category_permission(id, 'MANAGE_ROLES')
          )
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id
        AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND NOT private.category_has_unviewable_channel(id)
          AND private.view_allowed_from_channel_row(
            server_id,
            id,
            true,
            COALESCE(permission_overrides, '{}'::jsonb)
          )
          AND (
            private.has_category_permission(id, 'MANAGE_CHANNELS')
            OR private.has_category_permission(id, 'MANAGE_ROLES')
          )
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Manage categories delete" ON public.channel_categories;
CREATE POLICY "Manage categories delete"
  ON public.channel_categories
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id
        AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND NOT private.category_has_unviewable_channel(id)
          AND private.view_allowed_from_channel_row(
            server_id,
            id,
            true,
            COALESCE(permission_overrides, '{}'::jsonb)
          )
          AND private.has_category_permission(id, 'MANAGE_CHANNELS')
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

CREATE OR REPLACE FUNCTION public.list_fully_manageable_category_ids(p_server_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(array_agg(cat.id), '{}'::uuid[])
  FROM public.channel_categories cat
  WHERE cat.server_id = p_server_id
    AND (SELECT auth.uid()) IS NOT NULL
    AND private.is_server_member(p_server_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = p_server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(p_server_id, 'ADMINISTRATOR')
      OR private.has_server_permission(p_server_id, 'MANAGE_CHANNELS')
    )
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = p_server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(p_server_id, 'ADMINISTRATOR')
      OR (
        NOT private.category_has_unviewable_channel(cat.id)
        AND private.view_allowed_from_channel_row(
          p_server_id,
          cat.id,
          true,
          COALESCE(cat.permission_overrides, '{}'::jsonb)
        )
        AND private.has_category_permission(cat.id, 'MANAGE_CHANNELS')
      )
    );
$function$;

CREATE OR REPLACE FUNCTION public.list_readable_channel_overrides(p_server_id uuid)
RETURNS TABLE(id uuid, permission_overrides jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    c.id,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = p_server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(p_server_id, 'ADMINISTRATOR')
      OR private.has_channel_permission(c.id, 'MANAGE_ROLES')
      THEN COALESCE(c.permission_overrides, '{}'::jsonb)
      ELSE private.redact_channel_view_overrides(
        COALESCE(c.permission_overrides, '{}'::jsonb),
        p_server_id,
        (SELECT auth.uid())
      )
    END
  FROM public.channels c
  WHERE c.server_id = p_server_id
    AND (SELECT auth.uid()) IS NOT NULL
    AND private.is_server_member(p_server_id)
    AND private.has_channel_permission(c.id, 'VIEW_CHANNEL');
$function$;

REVOKE ALL ON FUNCTION public.list_fully_manageable_category_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_fully_manageable_category_ids(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.list_readable_channel_overrides(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_readable_channel_overrides(uuid) TO authenticated, service_role;
