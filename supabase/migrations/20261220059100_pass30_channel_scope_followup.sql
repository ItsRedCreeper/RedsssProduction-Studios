-- Keep private-category/channel actor VIEW before overwrite checks, and
-- let category sync/materialize keep working for channel managers.

CREATE OR REPLACE FUNCTION private.keep_private_category_manager_view()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- Synced channels inherit category overrides, including the manager VIEW allow.
  IF TG_TABLE_NAME = 'channels'
     AND COALESCE(NEW.permissions_synced, false)
     AND NEW.category_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);
  IF COALESCE(v_overrides -> '@everyone' ->> 'VIEW_CHANNEL', '') IN ('false', 'deny')
     OR (v_overrides -> '@everyone' -> 'VIEW_CHANNEL') = 'false'::jsonb THEN
    v_overrides := jsonb_set(
      v_overrides,
      ARRAY['user:' || v_uid::text, 'VIEW_CHANNEL'],
      'true'::jsonb,
      true
    );
    NEW.permission_overrides := v_overrides;
  END IF;
  RETURN NEW;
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
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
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

DROP TRIGGER IF EXISTS trg_keep_private_category_manager_view ON public.channel_categories;
DROP TRIGGER IF EXISTS trg_enforce_category_actor_view ON public.channel_categories;
CREATE TRIGGER trg_enforce_category_actor_view
  BEFORE INSERT OR UPDATE OF permission_overrides ON public.channel_categories
  FOR EACH ROW
  EXECUTE FUNCTION private.keep_private_category_manager_view();

DROP TRIGGER IF EXISTS trg_enforce_channel_actor_view ON public.channels;
CREATE TRIGGER trg_enforce_channel_actor_view
  BEFORE INSERT OR UPDATE OF permission_overrides ON public.channels
  FOR EACH ROW
  EXECUTE FUNCTION private.keep_private_category_manager_view();

REVOKE ALL ON FUNCTION private.enforce_channel_manage_scope() FROM PUBLIC, anon, authenticated;
