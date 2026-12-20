-- Manage Channels could still create or move a channel into a category
-- they cannot fully view. Category SELECT then leaked that private
-- category's name and overwrite map. Placement now uses the same
-- unviewable-channel rule as category UPDATE. Empty categories stay
-- allowed. keep_placed_channel_creator_view no longer grants VIEW into
-- a category the actor was not allowed to manage.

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
     AND private.category_has_unviewable_channel(NEW.category_id)
  THEN
    RAISE EXCEPTION 'You cannot place a channel in a category you cannot fully view';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_channel_category_server() FROM PUBLIC, anon, authenticated;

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
  IF NEW.category_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.servers s
       WHERE s.id = NEW.server_id AND s.owner_id = v_uid
     )
     AND NOT private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
     AND private.category_has_unviewable_channel(NEW.category_id)
  THEN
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

DROP POLICY IF EXISTS "Manage channels insert" ON public.channels;
CREATE POLICY "Manage channels insert" ON public.channels
  FOR INSERT TO authenticated
  WITH CHECK (
    (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = channels.server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR (
        (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          OR private.has_server_permission(server_id, 'ADMINISTRATOR')
        )
        AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
      )
    )
    AND (
      category_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = channels.server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      OR NOT private.category_has_unviewable_channel(category_id)
    )
  );
