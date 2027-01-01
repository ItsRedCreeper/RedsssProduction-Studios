-- Pass 36: keep fully-viewable category ids available to Manage Permissions
-- editors, while rename/delete still require category-level Manage Channel.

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
      OR private.has_server_permission(p_server_id, 'MANAGE_ROLES')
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
      )
    );
$function$;

REVOKE ALL ON FUNCTION public.list_fully_manageable_category_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_fully_manageable_category_ids(uuid) TO authenticated, service_role;
