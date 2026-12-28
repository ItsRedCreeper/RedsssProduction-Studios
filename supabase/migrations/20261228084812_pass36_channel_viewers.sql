-- Pass 36: channel member lists must not infer View from redacted overwrite maps.

CREATE OR REPLACE FUNCTION public.list_channel_viewers(p_channel_id uuid)
RETURNS TABLE(user_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_server_id uuid;
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR p_channel_id IS NULL THEN
    RETURN;
  END IF;

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN;
  END IF;
  IF NOT private.is_server_member(v_server_id) THEN
    RETURN;
  END IF;
  IF NOT private.has_channel_permission(p_channel_id, 'VIEW_CHANNEL') THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT sm.user_id
  FROM public.server_members sm
  WHERE sm.server_id = v_server_id
    AND private.has_channel_permission_for(
      sm.user_id,
      p_channel_id,
      'VIEW_CHANNEL'
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.list_channel_viewers(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_channel_viewers(uuid) TO authenticated;
