-- Public join could skip private channels, and a duplicate retry never
-- repaired a missing read cursor. Seed only the channels that still have none.

CREATE OR REPLACE FUNCTION public.seed_missing_channel_reads(p_server_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR p_server_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT private.is_server_member(p_server_id) THEN
    RAISE EXCEPTION 'Not a server member';
  END IF;
  INSERT INTO public.user_channel_reads (user_id, channel_id, last_read_at)
  SELECT v_uid, c.id, now()
  FROM public.channels c
  WHERE c.server_id = p_server_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.user_channel_reads r
      WHERE r.user_id = v_uid
        AND r.channel_id = c.id
    );
END;
$$;

REVOKE ALL ON FUNCTION public.seed_missing_channel_reads(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seed_missing_channel_reads(uuid) TO authenticated, service_role;
