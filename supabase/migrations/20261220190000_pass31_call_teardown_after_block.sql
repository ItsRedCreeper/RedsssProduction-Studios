-- Block or ignore during a ring must still deliver decline/cancel/end/left.
-- Invite writes stay blocked after either-side block or ignore.

CREATE OR REPLACE FUNCTION private.can_write_call_inbox(p_topic text, p_payload jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_topic text := p_topic;
  v_kind text;
BEGIN
  IF v_uid IS NULL OR v_topic IS NULL THEN
    RETURN false;
  END IF;
  IF left(v_topic, 9) = 'realtime:' THEN
    v_topic := substr(v_topic, 10);
  END IF;
  IF v_topic NOT LIKE 'call-inbox:%' THEN
    RETURN false;
  END IF;
  v_id := private.realtime_topic_uuid(v_topic, 'call-inbox:');
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  IF v_id = v_uid THEN
    RETURN true;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.dm_participants me
    JOIN public.dm_participants them
      ON them.conversation_id = me.conversation_id
     AND them.user_id = v_id
     AND COALESCE(them.hidden, false) = false
    WHERE me.user_id = v_uid
      AND COALESCE(me.hidden, false) = false
  ) THEN
    RETURN false;
  END IF;

  v_kind := COALESCE(p_payload ->> 'kind', p_payload -> 'payload' ->> 'kind');
  IF v_kind IN ('cancel', 'end', 'left', 'decline') THEN
    RETURN true;
  END IF;

  IF private.users_are_blocked(v_uid, v_id)
     OR private.users_are_ignored(v_uid, v_id)
     OR private.users_are_ignored(v_id, v_uid) THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.dm_call_sessions s
    JOIN public.dm_participants me
      ON me.conversation_id = s.conversation_id
     AND me.user_id = v_uid
     AND COALESCE(me.hidden, false) = false
    JOIN public.dm_participants them
      ON them.conversation_id = s.conversation_id
     AND them.user_id = v_id
     AND COALESCE(them.hidden, false) = false
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.can_write_call_inbox(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_write_call_inbox(text, jsonb) TO authenticated;
