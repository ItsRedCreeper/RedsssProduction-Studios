-- Pass 30: inherited category maps, creator view after private placement,
-- and server-wide channel name checks.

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
BEGIN
  IF v_uid IS NULL OR current_setting('app.category_materialize', true) = '1' THEN
    RETURN NEW;
  END IF;

  v_server_id := NEW.server_id;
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

  v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);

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

CREATE OR REPLACE FUNCTION private.keep_placed_channel_creator_view()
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
  IF private.view_allowed_from_channel_row(
    NEW.server_id,
    NEW.category_id,
    NEW.permissions_synced,
    NEW.permission_overrides
  ) THEN
    RETURN NEW;
  END IF;
  IF NOT private.has_server_permission(NEW.server_id, 'MANAGE_CHANNELS')
     AND NOT EXISTS (
       SELECT 1 FROM public.servers s
       WHERE s.id = NEW.server_id AND s.owner_id = v_uid
     ) THEN
    RETURN NEW;
  END IF;

  -- Keep the manager able to read the row they just created or moved.
  v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);
  IF COALESCE(NEW.permissions_synced, false) AND NEW.category_id IS NOT NULL THEN
    SELECT COALESCE(cat.permission_overrides, v_overrides)
      INTO v_overrides
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id;
  END IF;
  v_overrides := jsonb_set(
    COALESCE(v_overrides, '{}'::jsonb),
    ARRAY['user:' || v_uid::text, 'VIEW_CHANNEL'],
    'true'::jsonb,
    true
  );
  NEW.permission_overrides := v_overrides;
  NEW.permissions_synced := false;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_keep_placed_channel_creator_view ON public.channels;
CREATE TRIGGER trg_keep_placed_channel_creator_view
  BEFORE INSERT OR UPDATE ON public.channels
  FOR EACH ROW
  EXECUTE FUNCTION private.keep_placed_channel_creator_view();

CREATE OR REPLACE FUNCTION private.enforce_channel_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.name := lower(btrim(NEW.name));
  IF NEW.name IS NULL OR char_length(NEW.name) < 2 OR char_length(NEW.name) > 40 THEN
    RAISE EXCEPTION 'Channel name must be 2 to 40 characters';
  END IF;
  IF TG_OP = 'INSERT' OR NEW.name IS DISTINCT FROM OLD.name THEN
    IF EXISTS (
      SELECT 1
      FROM public.channels c
      WHERE c.server_id = NEW.server_id
        AND c.type = NEW.type
        AND lower(c.name) = NEW.name
        AND c.id IS DISTINCT FROM NEW.id
    ) THEN
      RAISE EXCEPTION 'A channel with that name already exists';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_channel_name ON public.channels;
CREATE TRIGGER trg_enforce_channel_name
  BEFORE INSERT OR UPDATE OF name ON public.channels
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_channel_name();

REVOKE ALL ON FUNCTION private.keep_placed_channel_creator_view() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.enforce_channel_name() FROM PUBLIC, anon, authenticated;
