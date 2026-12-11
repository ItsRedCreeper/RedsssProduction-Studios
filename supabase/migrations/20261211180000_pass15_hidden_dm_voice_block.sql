-- Pass 15:
-- 1) Closed (hidden) DMs cannot use call/typing realtime topics.
-- 2) Blocking someone who shares your voice channel ejects both seats.

CREATE OR REPLACE FUNCTION private.can_use_realtime_topic(p_topic text, p_write boolean)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_topic text := p_topic;
BEGIN
  IF v_uid IS NULL OR v_topic IS NULL THEN
    RETURN false;
  END IF;
  IF left(v_topic, 9) = 'realtime:' THEN
    v_topic := substr(v_topic, 10);
  END IF;

  IF v_topic LIKE 'call-inbox:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'call-inbox:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    IF NOT COALESCE(p_write, false) THEN
      RETURN v_id = v_uid;
    END IF;
    IF v_id = v_uid THEN
      RETURN true;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants me
      JOIN public.dm_participants them
        ON them.conversation_id = me.conversation_id
      WHERE me.user_id = v_uid
        AND them.user_id = v_id
        AND COALESCE(me.hidden, false) = false
        AND COALESCE(them.hidden, false) = false
    );
  END IF;

  IF v_topic LIKE 'call-ctrl:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'call-ctrl:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = v_id
        AND p.user_id = v_uid
        AND COALESCE(p.hidden, false) = false
    );
  END IF;

  IF v_topic LIKE 'typing:dm:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'typing:dm:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = v_id
        AND p.user_id = v_uid
        AND COALESCE(p.hidden, false) = false
    );
  END IF;

  IF v_topic LIKE 'typing:channel:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'typing:channel:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  IF v_topic LIKE 'voice-speaking:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'voice-speaking:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  IF v_topic LIKE 'voice-roster:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'voice-roster:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.is_server_member_for(v_id, v_uid);
  END IF;

  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.block_user(target_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF target_id IS NULL OR target_id = auth.uid() THEN
    RAISE EXCEPTION 'invalid target';
  END IF;

  DELETE FROM public.ignored_users
  WHERE ignorer_id = auth.uid() AND ignored_id = target_id;

  INSERT INTO public.blocked_users (blocker_id, blocked_id)
  VALUES (auth.uid(), target_id)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

  DELETE FROM public.friends
  WHERE (user_id = auth.uid() AND friend_id = target_id)
     OR (user_id = target_id AND friend_id = auth.uid());

  -- Mid-call / mid-voice block: drop both seats when they share a channel so
  -- LiveKit join gates and roster RLS stay consistent (Pass 14 join deny alone
  -- does not eject already-seated pairs).
  DELETE FROM public.voice_states
  WHERE user_id IN (auth.uid(), target_id)
    AND channel_id IN (
      SELECT vs1.channel_id
      FROM public.voice_states vs1
      JOIN public.voice_states vs2
        ON vs1.channel_id = vs2.channel_id
      WHERE vs1.user_id = auth.uid()
        AND vs2.user_id = target_id
    );
END;
$function$;
