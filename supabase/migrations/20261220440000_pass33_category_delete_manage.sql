-- Category delete materializes synced overrides, then the FK unlinks
-- channels. The materialize flag was cleared before that unlink, so
-- enforce_channel_manage_scope treated category_id = null as a manage
-- write and rolled the delete back for non-admin managers.
-- Also expose which categories the actor can fully manage.

CREATE OR REPLACE FUNCTION public.enforce_category_delete_materialize()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM set_config('app.category_materialize', '1', true);
  UPDATE public.channels c
  SET
    permission_overrides = COALESCE(OLD.permission_overrides, '{}'::jsonb),
    permissions_synced = false
  WHERE c.category_id = OLD.id
    AND COALESCE(c.permissions_synced, false);
  -- Leave the flag on for the rest of the transaction so the FK unlink
  -- is not treated as a Manage Channel write.
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_channel_manage_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides_changed boolean;
  v_settings_changed boolean;
  v_category_sync boolean := false;
  v_cat_overrides jsonb;
BEGIN
  IF v_uid IS NULL OR current_setting('app.category_materialize', true) = '1' THEN
    RETURN NEW;
  END IF;
  -- FK ON DELETE SET NULL after a category row is gone is not a manage write.
  IF TG_OP = 'UPDATE'
     AND NEW.category_id IS NULL
     AND OLD.category_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.channel_categories cat WHERE cat.id = OLD.category_id
     ) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.permissions_synced, false) AND NEW.category_id IS NOT NULL THEN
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
    IF COALESCE(NEW.permission_overrides, '{}'::jsonb) IS DISTINCT FROM '{}'::jsonb
       AND NOT private.has_server_permission(NEW.server_id, 'MANAGE_ROLES') THEN
      RAISE EXCEPTION 'Missing Manage Permissions for this channel';
    END IF;
    RETURN NEW;
  END IF;

  v_overrides_changed :=
    NEW.permission_overrides IS DISTINCT FROM OLD.permission_overrides
    OR NEW.permissions_synced IS DISTINCT FROM OLD.permissions_synced;
  v_settings_changed :=
    NEW.name IS DISTINCT FROM OLD.name
    OR NEW.topic IS DISTINCT FROM OLD.topic
    OR NEW.slowmode_seconds IS DISTINCT FROM OLD.slowmode_seconds
    OR NEW.nsfw IS DISTINCT FROM OLD.nsfw
    OR NEW.category_id IS DISTINCT FROM OLD.category_id
    OR NEW.position IS DISTINCT FROM OLD.position
    OR NEW.type IS DISTINCT FROM OLD.type;

  IF v_overrides_changed
     AND COALESCE(NEW.permissions_synced, false)
     AND NEW.category_id IS NOT NULL THEN
    SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id;
    v_category_sync :=
      COALESCE(NEW.permission_overrides, '{}'::jsonb)
      IS NOT DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb);
  END IF;

  IF v_overrides_changed AND NOT v_category_sync
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_ROLES') THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
  END IF;
  IF (v_settings_changed OR v_category_sync)
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_CHANNELS') THEN
    RAISE EXCEPTION 'Missing Manage Channel permission for this channel';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_fully_manageable_category_ids(p_server_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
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
      OR NOT private.category_has_unviewable_channel(cat.id)
    );
$$;

REVOKE ALL ON FUNCTION public.list_fully_manageable_category_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_fully_manageable_category_ids(uuid) TO authenticated, service_role;
