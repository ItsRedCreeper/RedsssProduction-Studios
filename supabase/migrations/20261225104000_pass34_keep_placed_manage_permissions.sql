-- keep_placed ran after Manage Permissions checks and could unsync a
-- inherited private map. Fully manageable categories also ignored the
-- category overwrite map when every current child channel was viewable.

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
  -- Writing a VIEW allow and unsyncing is an overwrite change.
  IF NOT EXISTS (
       SELECT 1 FROM public.servers s
       WHERE s.id = NEW.server_id AND s.owner_id = v_uid
     )
     AND NOT private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
     AND NOT private.has_server_permission(NEW.server_id, 'MANAGE_ROLES')
  THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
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
DROP TRIGGER IF EXISTS trg_b_keep_placed_channel_creator_view ON public.channels;
CREATE TRIGGER trg_b_keep_placed_channel_creator_view
  BEFORE INSERT OR UPDATE ON public.channels
  FOR EACH ROW
  EXECUTE FUNCTION private.keep_placed_channel_creator_view();

CREATE OR REPLACE FUNCTION public.enforce_channel_category_server()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id
      AND cat.server_id = NEW.server_id
  ) THEN
    RAISE EXCEPTION 'Category must belong to the same server';
  END IF;

  IF NEW.category_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.category_id IS DISTINCT FROM OLD.category_id)
     AND v_uid IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.servers s
       WHERE s.id = NEW.server_id AND s.owner_id = v_uid
     )
     AND NOT private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
     AND (
       private.category_has_unviewable_channel(NEW.category_id)
       OR NOT private.view_allowed_from_channel_row(
         NEW.server_id,
         NEW.category_id,
         true,
         '{}'::jsonb
       )
     )
  THEN
    RAISE EXCEPTION 'You cannot place a channel in a category you cannot fully view';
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
      OR (
        NOT private.category_has_unviewable_channel(cat.id)
        AND private.view_allowed_from_channel_row(
          p_server_id,
          cat.id,
          true,
          COALESCE(cat.permission_overrides, '{}'::jsonb)
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.list_fully_manageable_category_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_fully_manageable_category_ids(uuid) TO authenticated, service_role;
