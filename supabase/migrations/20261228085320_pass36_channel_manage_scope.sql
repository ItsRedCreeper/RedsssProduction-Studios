-- Pass 36: synced moves may inherit without Manage Permissions only when the
-- new map is the materialized category map. Same-category Match/Reset still
-- needs Manage Permissions.

CREATE OR REPLACE FUNCTION private.enforce_channel_manage_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides_changed boolean;
  v_settings_changed boolean;
  v_category_sync boolean := false;
  v_inherit_rewrite boolean := false;
  v_cat_overrides jsonb;
BEGIN
  IF v_uid IS NULL OR current_setting('app.category_materialize', true) = '1' THEN
    RETURN NEW;
  END IF;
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

  -- Moving into a category may copy that category map with Manage Channel only.
  -- Same-category Match/Reset still needs Manage Permissions.
  IF v_overrides_changed
     AND COALESCE(NEW.permissions_synced, false)
     AND NEW.category_id IS NOT NULL
     AND OLD.category_id IS DISTINCT FROM NEW.category_id THEN
    SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id;
    v_category_sync :=
      COALESCE(NEW.permission_overrides, '{}'::jsonb)
      IS NOT DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb);
  END IF;

  -- Leaving a synced category materializes the old map. That inherit rewrite
  -- is a Manage Channels action, not a manual overwrite edit.
  IF v_overrides_changed
     AND COALESCE(OLD.permissions_synced, false)
     AND NOT COALESCE(NEW.permissions_synced, false)
     AND OLD.category_id IS DISTINCT FROM NEW.category_id THEN
    SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
    FROM public.channel_categories cat
    WHERE cat.id = OLD.category_id;
    v_inherit_rewrite :=
      COALESCE(NEW.permission_overrides, '{}'::jsonb)
      IS NOT DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb);
  END IF;

  IF v_overrides_changed
     AND NOT v_category_sync
     AND NOT v_inherit_rewrite
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_ROLES') THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
  END IF;
  IF (v_settings_changed OR v_category_sync OR v_inherit_rewrite)
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_CHANNELS') THEN
    RAISE EXCEPTION 'Missing Manage Channel permission for this channel';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.enforce_channel_manage_scope() FROM PUBLIC, anon, authenticated;
