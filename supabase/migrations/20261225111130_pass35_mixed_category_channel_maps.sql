-- Pass 35: let channel permission saves read inherited maps for viewable synced children
-- in mixed-visibility categories, without exposing fully hidden category maps.

CREATE OR REPLACE FUNCTION public.list_readable_category_overrides(p_server_id uuid)
 RETURNS TABLE(id uuid, permission_overrides jsonb)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    AND (
      cat.id = ANY (public.list_fully_manageable_category_ids(p_server_id))
      OR EXISTS (
        SELECT 1
        FROM public.channels c
        WHERE c.category_id = cat.id
          AND c.server_id = p_server_id
          AND COALESCE(c.permissions_synced, false)
          AND private.has_channel_permission(c.id, 'VIEW_CHANNEL')
      )
    );
$function$;

REVOKE ALL ON FUNCTION public.list_readable_category_overrides(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_readable_category_overrides(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_readable_category_overrides(uuid) TO service_role;
