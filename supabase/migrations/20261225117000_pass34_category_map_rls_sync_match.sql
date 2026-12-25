-- Category UPDATE/DELETE still skipped the category-map view check.
-- Category permission saves could fail when a synced child denied Manage
-- Permissions. Ordinary members could still load fully viewable category maps.
-- Match/Reset needed the category map even for mixed-visibility categories.

DROP POLICY IF EXISTS "Manage categories update" ON public.channel_categories;
CREATE POLICY "Manage categories update"
  ON public.channel_categories
  FOR UPDATE
  TO authenticated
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
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Manage categories delete" ON public.channel_categories;
CREATE POLICY "Manage categories delete"
  ON public.channel_categories
  FOR DELETE
  TO authenticated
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
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

CREATE OR REPLACE FUNCTION private.sync_synced_channel_overrides()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('app.category_materialize', '1', true);
  UPDATE public.channels
  SET
    permission_overrides = COALESCE(NEW.permission_overrides, '{}'::jsonb),
    permissions_synced = true
  WHERE category_id = NEW.id
    AND COALESCE(permissions_synced, false) = true;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_synced_channel_overrides() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_readable_category_overrides(p_server_id uuid)
RETURNS TABLE(id uuid, permission_overrides jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT cat.id, COALESCE(cat.permission_overrides, '{}'::jsonb)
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
    AND cat.id = ANY (public.list_fully_manageable_category_ids(p_server_id));
$$;

REVOKE ALL ON FUNCTION public.list_readable_category_overrides(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_readable_category_overrides(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_channel_to_category(p_channel_id uuid)
RETURNS public.channels
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_channel public.channels;
  v_overrides jsonb;
BEGIN
  IF v_uid IS NULL OR p_channel_id IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_channel
  FROM public.channels
  WHERE id = p_channel_id;
  IF NOT FOUND OR v_channel.category_id IS NULL THEN
    RAISE EXCEPTION 'channel not found';
  END IF;

  IF private.member_is_timed_out(v_channel.server_id, v_uid) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_channel.server_id AND s.owner_id = v_uid
  )
     AND NOT private.has_server_permission(v_channel.server_id, 'ADMINISTRATOR')
     AND (
       NOT private.has_channel_permission_for(v_uid, v_channel.id, 'MANAGE_CHANNELS')
       OR NOT private.has_channel_permission_for(v_uid, v_channel.id, 'MANAGE_ROLES')
     ) THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
  END IF;

  SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
    INTO v_overrides
  FROM public.channel_categories cat
  WHERE cat.id = v_channel.category_id
    AND cat.server_id = v_channel.server_id;
  IF v_overrides IS NULL THEN
    RAISE EXCEPTION 'category not found';
  END IF;

  PERFORM set_config('app.category_materialize', '1', true);
  UPDATE public.channels
  SET
    permission_overrides = v_overrides,
    permissions_synced = true
  WHERE id = v_channel.id
  RETURNING * INTO v_channel;

  RETURN v_channel;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_channel_to_category(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_channel_to_category(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
