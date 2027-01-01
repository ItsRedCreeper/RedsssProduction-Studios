-- Pass 36: a just-answered 1:1 call must not be torn down by the ring timeout.

CREATE OR REPLACE FUNCTION private.lock_dm_call_session_on_seat()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  PERFORM 1
  FROM public.dm_call_sessions s
  WHERE s.conversation_id = NEW.conversation_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no call session';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.lock_dm_call_session_on_seat() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_lock_dm_call_session_on_seat ON public.dm_call_participants;
CREATE TRIGGER trg_lock_dm_call_session_on_seat
  BEFORE INSERT OR UPDATE ON public.dm_call_participants
  FOR EACH ROW
  EXECUTE FUNCTION private.lock_dm_call_session_on_seat();

CREATE OR REPLACE FUNCTION public.insert_missed_call_dm(p_conversation_id uuid, p_content text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_group boolean;
  v_kind text;
  v_duration text;
  v_duration_int integer;
  v_caller text;
  v_peer text;
  v_peer_id uuid;
  v_content text;
  v_session_created timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_content IS NULL
     OR (
       p_content NOT LIKE '[[missed_call]]|%'
       AND p_content NOT LIKE '__missed_call__|%'
     ) THEN
    RAISE EXCEPTION 'invalid missed call payload';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dm_participants dp
    WHERE dp.conversation_id = p_conversation_id
      AND dp.user_id = v_uid
      AND COALESCE(dp.hidden, false) = false
  ) THEN
    RAISE EXCEPTION 'not a participant';
  END IF;

  SELECT COALESCE(d.is_group, false) INTO v_group
  FROM public.dm_conversations d
  WHERE d.id = p_conversation_id;

  IF COALESCE(v_group, false) THEN
    RAISE EXCEPTION 'missed call is 1:1 only';
  END IF;

  IF public.dm_conversation_peer_blocked_or_ignored(p_conversation_id) THEN
    RAISE EXCEPTION 'blocked';
  END IF;

  SELECT s.created_at INTO v_session_created
  FROM public.dm_call_sessions s
  WHERE s.conversation_id = p_conversation_id
    AND s.started_by = v_uid
    AND s.created_at > timezone('utc', now()) - interval '2 minutes'
  FOR UPDATE;

  IF v_session_created IS NULL THEN
    RAISE EXCEPTION 'no recent call session';
  END IF;

  -- A crashed peer can leave a seat until the 90s sweep. Only a recently
  -- heartbeating seat means the callee actually answered.
  IF EXISTS (
    SELECT 1
    FROM public.dm_call_participants cp
    WHERE cp.conversation_id = p_conversation_id
      AND cp.user_id <> v_uid
      AND COALESCE(cp.updated_at, cp.joined_at) > timezone('utc', now()) - interval '50 seconds'
  ) THEN
    RAISE EXCEPTION 'call already answered';
  END IF;

  v_kind := split_part(p_content, '|', 2);
  IF v_kind IS DISTINCT FROM 'video' THEN
    v_kind := 'voice';
  END IF;
  v_duration := split_part(p_content, '|', 5);
  IF v_duration !~ '^[0-9]+$' THEN
    v_duration := '30';
  END IF;
  v_duration_int := LEAST(GREATEST(v_duration::integer, 1), 300);
  v_duration := v_duration_int::text;

  SELECT COALESCE(username, 'Someone') INTO v_caller
  FROM public.profiles WHERE id = v_uid;

  SELECT other.user_id INTO v_peer_id
  FROM public.dm_participants other
  WHERE other.conversation_id = p_conversation_id
    AND other.user_id <> v_uid
  ORDER BY other.user_id
  LIMIT 1;

  SELECT COALESCE(username, 'Someone') INTO v_peer
  FROM public.profiles WHERE id = v_peer_id;

  v_content := '[[missed_call]]|' || v_kind || '|'
    || replace(COALESCE(v_caller, 'Someone'), '|', '') || '|'
    || replace(COALESCE(v_peer, 'Someone'), '|', '') || '|'
    || v_duration;

  -- Recheck immediately before writing. Seat inserts take the same session lock.
  IF EXISTS (
    SELECT 1
    FROM public.dm_call_participants cp
    WHERE cp.conversation_id = p_conversation_id
      AND cp.user_id <> v_uid
      AND COALESCE(cp.updated_at, cp.joined_at) > timezone('utc', now()) - interval '50 seconds'
  ) THEN
    RAISE EXCEPTION 'call already answered';
  END IF;

  PERFORM set_config('app.system_message', '1', true);
  INSERT INTO public.dm_messages (
    conversation_id, user_id, content, is_system, pinned
  ) VALUES (
    p_conversation_id, v_uid, v_content, true, false
  )
  RETURNING id INTO v_id;

  IF EXISTS (
    SELECT 1
    FROM public.dm_call_participants cp
    WHERE cp.conversation_id = p_conversation_id
      AND cp.user_id <> v_uid
      AND COALESCE(cp.updated_at, cp.joined_at) > timezone('utc', now()) - interval '50 seconds'
  ) THEN
    RAISE EXCEPTION 'call already answered';
  END IF;

  DELETE FROM public.dm_call_participants
  WHERE conversation_id = p_conversation_id;
  DELETE FROM public.dm_call_sessions
  WHERE conversation_id = p_conversation_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.insert_missed_call_dm(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.insert_missed_call_dm(uuid, text) TO authenticated;
