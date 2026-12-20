-- Category RLS used EXISTS (SELECT ... FROM public.channels). Those
-- subqueries are filtered by channels SELECT, so hidden private channels
-- disappeared. A Manage Channels member could then read, rewrite, or
-- delete a category whose channels they cannot view.
-- Definer helpers see every channel in the category. Empty-category
-- Manage Channels access stays only when the helper reports zero rows.

CREATE INDEX IF NOT EXISTS channels_category_id_idx
  ON public.channels (category_id);

CREATE OR REPLACE FUNCTION private.category_has_channels(p_category_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL THEN true
    ELSE EXISTS (
      SELECT 1
      FROM public.channels c
      WHERE c.category_id = p_category_id
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.category_has_unviewable_channel(p_category_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL THEN true
    ELSE EXISTS (
      SELECT 1
      FROM public.channels c
      WHERE c.category_id = p_category_id
        AND NOT COALESCE(
          private.has_channel_permission(c.id, 'VIEW_CHANNEL'),
          false
        )
    )
  END;
$$;

REVOKE ALL ON FUNCTION private.category_has_channels(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.category_has_unviewable_channel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.category_has_channels(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.category_has_unviewable_channel(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "Members can view categories" ON public.channel_categories;
CREATE POLICY "Members can view categories" ON public.channel_categories
  FOR SELECT TO authenticated
  USING (
    private.is_server_member(server_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      OR EXISTS (
        SELECT 1 FROM public.channels c
        WHERE c.category_id = channel_categories.id
          AND private.has_channel_permission(c.id, 'VIEW_CHANNEL')
      )
      OR (
        private.has_server_permission(server_id, 'MANAGE_CHANNELS')
        AND NOT (SELECT private.category_has_channels(channel_categories.id))
      )
    )
  );

DROP POLICY IF EXISTS "Manage categories update" ON public.channel_categories;
CREATE POLICY "Manage categories update" ON public.channel_categories
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND NOT (SELECT private.category_has_unviewable_channel(channel_categories.id))
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND NOT (SELECT private.category_has_unviewable_channel(channel_categories.id))
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Manage categories delete" ON public.channel_categories;
CREATE POLICY "Manage categories delete" ON public.channel_categories
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'ADMINISTRATOR')
        OR (
          private.has_server_permission(server_id, 'MANAGE_CHANNELS')
          AND NOT (SELECT private.category_has_unviewable_channel(channel_categories.id))
        )
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );
