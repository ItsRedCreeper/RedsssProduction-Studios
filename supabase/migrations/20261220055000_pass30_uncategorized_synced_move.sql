-- An uncategorized channel can be marked permissions_synced while still using
-- its own overrides. Moving it into a category must not start inheriting the
-- category map and drop those private overrides.

CREATE OR REPLACE FUNCTION public.enforce_channel_server_and_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cat_overrides jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.permissions_synced, false)
       AND NEW.category_id IS NOT NULL
       AND NEW.permission_overrides IS NOT NULL
       AND NEW.permission_overrides <> '{}'::jsonb THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id;
      IF NEW.permission_overrides IS DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb) THEN
        NEW.permissions_synced := false;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.server_id IS DISTINCT FROM OLD.server_id THEN
      RAISE EXCEPTION 'Cannot move a channel to another server';
    END IF;

    IF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NULL
       AND NEW.category_id IS NOT NULL
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id;
      IF COALESCE(OLD.permission_overrides, '{}'::jsonb)
         IS DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb) THEN
        NEW.permissions_synced := false;
      ELSE
        NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
        NEW.permissions_synced := true;
      END IF;
    ELSIF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NOT NULL
       AND NEW.category_id IS DISTINCT FROM OLD.category_id
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      IF NEW.category_id IS NULL THEN
        SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
        INTO v_cat_overrides
        FROM public.channel_categories cat
        WHERE cat.id = OLD.category_id;
        NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
        NEW.permissions_synced := false;
      ELSE
        SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
        INTO v_cat_overrides
        FROM public.channel_categories cat
        WHERE cat.id = NEW.category_id;
        NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
        NEW.permissions_synced := true;
      END IF;
    ELSIF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NOT NULL
       AND COALESCE(NEW.permissions_synced, false) IS DISTINCT FROM true
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = OLD.category_id;
      NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
      NEW.permissions_synced := false;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Uncategorized channels already use their own override map. Clear the stale
-- synced flag so a later category move cannot treat them as inherited.
UPDATE public.channels
SET permissions_synced = false
WHERE category_id IS NULL
  AND COALESCE(permissions_synced, false) = true;
