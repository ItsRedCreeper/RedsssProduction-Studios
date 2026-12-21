-- Discover stats are a signed-in aggregate. anon must not read public-server
-- member and online counts through this SECURITY DEFINER RPC.

CREATE OR REPLACE FUNCTION public.discover_server_stats()
RETURNS TABLE(server_id uuid, member_count bigint, online_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    sm.server_id,
    COUNT(*)::bigint AS member_count,
    COUNT(*) FILTER (
      WHERE COALESCE(p.manual_status, '') <> 'offline'
        AND COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
        AND p.last_seen_at IS NOT NULL
        AND p.last_seen_at > now() - interval '2 minutes'
    )::bigint AS online_count
  FROM public.server_members sm
  INNER JOIN public.servers s
    ON s.id = sm.server_id
   AND s.is_public = true
  INNER JOIN public.profiles p
    ON p.id = sm.user_id
  WHERE auth.uid() IS NOT NULL
  GROUP BY sm.server_id;
$$;

REVOKE ALL ON FUNCTION public.discover_server_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.discover_server_stats() TO authenticated;
