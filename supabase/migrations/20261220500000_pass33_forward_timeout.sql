-- Timed-out members must not see or use forward destinations in that server.
-- Owners and Administrators stay exempt via private.member_is_timed_out.

CREATE OR REPLACE FUNCTION public.list_forward_channels()
RETURNS TABLE(id uuid, server_id uuid, name text, type text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT c.id, c.server_id, c.name, c.type
  FROM public.channels c
  WHERE auth.uid() IS NOT NULL
    AND c.type = 'text'
    AND private.has_channel_permission_for(auth.uid(), c.id, 'SEND_MESSAGES')
    AND NOT private.member_is_timed_out(c.server_id, auth.uid())
  ORDER BY c.name;
$$;

REVOKE ALL ON FUNCTION public.list_forward_channels() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_forward_channels() TO authenticated;
