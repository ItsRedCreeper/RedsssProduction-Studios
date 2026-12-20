-- Hidden-tab timer throttling can stretch a 15s voice heartbeat past 60s.
-- Keep live seats until they have been silent for three minutes.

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
  DELETE FROM public.voice_states vs
  WHERE vs.updated_at < timezone('utc', now()) - COALESCE(max_age, interval '180 seconds')
    AND (
      vs.user_id = auth.uid()
      OR private.is_server_member(vs.server_id)
    );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$function$;
