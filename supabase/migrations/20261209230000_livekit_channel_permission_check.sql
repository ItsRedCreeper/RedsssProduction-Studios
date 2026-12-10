-- Public wrapper so LiveKit token / voice restore can gate VIEW_CHANNEL + CONNECT.
CREATE OR REPLACE FUNCTION public.user_has_channel_permission(
  p_channel_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT private.has_channel_permission_for(
    (SELECT auth.uid()),
    p_channel_id,
    p_permission
  );
$$;

REVOKE ALL ON FUNCTION public.user_has_channel_permission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_has_channel_permission(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_channel_permission(uuid, text) TO service_role;
