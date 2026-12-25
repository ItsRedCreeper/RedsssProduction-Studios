-- Heartbeats could overwrite Idle/DND from another tab or a boot write.
-- Stored status now follows manual_status, except an explicit Offline leave.

CREATE OR REPLACE FUNCTION public.heartbeat_presence(
  p_status text,
  p_manual_status text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  next_manual text;
  current_manual text;
  effective_manual text;
  next_status text;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('online', 'idle', 'dnd', 'offline') THEN
    RAISE EXCEPTION 'Invalid status';
  END IF;

  IF p_manual_status IS NOT NULL THEN
    IF p_manual_status NOT IN ('online', 'idle', 'dnd', 'offline') THEN
      RAISE EXCEPTION 'Invalid manual status';
    END IF;
    next_manual := p_manual_status;
  END IF;

  SELECT p.manual_status INTO current_manual
  FROM public.profiles p
  WHERE p.id = uid;

  effective_manual := COALESCE(next_manual, current_manual, 'online');

  -- Offline leave still wins so sign-out can drop Idle/DND.
  -- Invisible, DND, and Idle stay locked to the stored preference.
  -- Auto/Online is the only mode that accepts the client status.
  next_status := CASE
    WHEN p_status = 'offline' THEN 'offline'
    WHEN effective_manual = 'offline' THEN 'offline'
    WHEN effective_manual = 'dnd' THEN 'dnd'
    WHEN effective_manual = 'idle' THEN 'idle'
    ELSE p_status
  END;

  UPDATE public.profiles
  SET
    status = next_status,
    last_seen_at = now(),
    manual_status = COALESCE(next_manual, manual_status)
  WHERE id = uid;
END;
$function$;

REVOKE ALL ON FUNCTION public.heartbeat_presence(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.heartbeat_presence(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat_presence(text, text) TO service_role;
