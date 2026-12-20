-- Pass 31 reopened a client-controlled stale window. Ignore max_age so a
-- member cannot wipe live voice seats with a zero or negative interval.

CREATE OR REPLACE FUNCTION public.cleanup_stale_voice_states(max_age interval DEFAULT '00:03:00'::interval)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  removed integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN 0;
  END IF;
  -- Keep the argument for existing callers, but never honor a client window.
  DELETE FROM public.voice_states vs
  WHERE vs.updated_at < timezone('utc', now()) - interval '180 seconds'
    AND (
      vs.user_id = auth.uid()
      OR private.is_server_member(vs.server_id)
    );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$function$;

REVOKE ALL ON FUNCTION public.cleanup_stale_voice_states(interval) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cleanup_stale_voice_states(interval) FROM anon;
GRANT EXECUTE ON FUNCTION public.cleanup_stale_voice_states(interval) TO authenticated, service_role;
