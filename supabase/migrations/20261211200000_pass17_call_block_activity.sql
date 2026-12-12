-- Pass 17: 1:1 call block when peer row is hidden; gate call session inserts;
-- consume missed-call sessions; harden group DM activity labels.

CREATE OR REPLACE FUNCTION public.dm_conversation_peer_blocked_or_ignored(
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL OR p_conversation_id IS NULL THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.dm_participants other
    WHERE other.conversation_id = p_conversation_id
      AND other.user_id IS DISTINCT FROM me
      AND (
        private.users_are_blocked(me, other.user_id)
        OR private.users_are_ignored(me, other.user_id)
      )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.dm_conversation_peer_blocked_or_ignored(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dm_conversation_peer_blocked_or_ignored(uuid)
  TO authenticated;

-- Create/refresh a call session only through this RPC (checks block/ignore/hidden).
CREATE OR REPLACE FUNCTION public.ensure_dm_call_session(
  p_conversation_id uuid,
  p_with_video boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
  v_group boolean;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_conversation_id IS NULL THEN
    RAISE EXCEPTION 'invalid conversation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dm_participants p
    WHERE p.conversation_id = p_conversation_id
      AND p.user_id = me
      AND COALESCE(p.hidden, false) = false
  ) THEN
    RAISE EXCEPTION 'not a visible participant';
  END IF;

  SELECT COALESCE(d.is_group, false) INTO v_group
  FROM public.dm_conversations d
  WHERE d.id = p_conversation_id;

  IF NOT COALESCE(v_group, false)
     AND public.dm_conversation_peer_blocked_or_ignored(p_conversation_id) THEN
    RAISE EXCEPTION 'blocked';
  END IF;

  INSERT INTO public.dm_call_sessions (
    conversation_id, started_by, with_video, created_at, updated_at
  ) VALUES (
    p_conversation_id, me, COALESCE(p_with_video, false),
    timezone('utc', now()), timezone('utc', now())
  )
  ON CONFLICT (conversation_id) DO UPDATE
    SET with_video = CASE
          WHEN public.dm_call_sessions.with_video OR EXCLUDED.with_video THEN true
          ELSE false
        END,
        updated_at = timezone('utc', now());
END;
$function$;

REVOKE ALL ON FUNCTION public.ensure_dm_call_session(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_dm_call_session(uuid, boolean) TO authenticated;

DROP POLICY IF EXISTS "dm_call_sessions_insert" ON public.dm_call_sessions;
-- Inserts go through ensure_dm_call_session (SECURITY DEFINER).

CREATE OR REPLACE FUNCTION public.insert_missed_call_dm(
  p_conversation_id uuid,
  p_content text
)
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

  -- One-shot: must be a real self-started session created recently (not bumped).
  SELECT s.created_at INTO v_session_created
  FROM public.dm_call_sessions s
  WHERE s.conversation_id = p_conversation_id
    AND s.started_by = v_uid
    AND s.created_at > timezone('utc', now()) - interval '2 minutes'
  FOR UPDATE;

  IF v_session_created IS NULL THEN
    RAISE EXCEPTION 'no recent call session';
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

  PERFORM set_config('app.system_message', '1', true);
  INSERT INTO public.dm_messages (
    conversation_id, user_id, content, is_system, pinned
  ) VALUES (
    p_conversation_id, v_uid, v_content, true, false
  )
  RETURNING id INTO v_id;

  -- Consume the session so the same row cannot re-ring / re-miss.
  DELETE FROM public.dm_call_participants
  WHERE conversation_id = p_conversation_id;
  DELETE FROM public.dm_call_sessions
  WHERE conversation_id = p_conversation_id;

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_user_activity(
  p_activity_type text,
  p_context_id text DEFAULT NULL,
  p_context_name text DEFAULT NULL,
  p_context_extra text DEFAULT NULL,
  p_is_public boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_channel uuid;
  v_name text := p_context_name;
  v_extra text := p_context_extra;
  v_context text := p_context_id;
  v_server_name text;
  v_public boolean := COALESCE(p_is_public, true);
  v_type text := COALESCE(NULLIF(trim(p_activity_type), ''), 'other');
  v_member boolean;
  v_is_public boolean;
  v_group boolean;
  v_peer uuid;
  v_peer_name text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF v_type IN ('server', 'voice') THEN
    SELECT s.name, s.is_public, true
      INTO v_server_name, v_is_public, v_member
    FROM public.servers s
    WHERE s.id::text = p_context_id
      AND EXISTS (
        SELECT 1
        FROM public.server_members sm
        WHERE sm.server_id = s.id
          AND sm.user_id = auth.uid()
      );

    IF v_server_name IS NULL THEN
      v_name := NULL;
      v_extra := NULL;
      v_context := NULL;
      v_public := false;
    ELSE
      v_public := COALESCE(v_is_public, false);
      IF v_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_channel := v_extra::uuid;
        IF NOT EXISTS (
          SELECT 1
          FROM public.channels c
          WHERE c.id = v_channel
            AND c.server_id::text = p_context_id
        ) OR private.channel_hidden_from_everyone(v_channel)
          OR NOT private.has_channel_permission_for(auth.uid(), v_channel, 'VIEW_CHANNEL') THEN
          v_name := v_server_name;
          v_extra := NULL;
        END IF;
      END IF;
    END IF;
  ELSIF v_type = 'dm' THEN
    v_public := false;
    IF v_context IS NULL
       OR v_context !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NOT public.is_dm_participant(v_context::uuid) THEN
      v_name := NULL;
      v_extra := NULL;
      v_context := NULL;
    ELSE
      SELECT COALESCE(d.is_group, false) INTO v_group
      FROM public.dm_conversations d
      WHERE d.id = v_context::uuid;
      IF COALESCE(v_group, false) THEN
        -- Never publish group titles or other members' names to mutual friends.
        v_name := 'a group DM';
        v_extra := NULL;
      ELSE
        SELECT other.user_id INTO v_peer
        FROM public.dm_participants other
        WHERE other.conversation_id = v_context::uuid
          AND other.user_id <> auth.uid()
        LIMIT 1;
        IF v_peer IS NULL OR private.users_are_blocked(auth.uid(), v_peer) THEN
          v_name := NULL;
          v_extra := NULL;
          v_context := NULL;
        ELSE
          SELECT COALESCE(username, 'Someone') INTO v_peer_name
          FROM public.profiles WHERE id = v_peer;
          v_name := v_peer_name;
          v_extra := v_peer::text;
        END IF;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.user_activity (
    user_id, activity_type, context_id, context_name, context_extra, is_public_context, updated_at
  ) VALUES (
    auth.uid(), v_type, v_context, v_name, v_extra, v_public, now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    activity_type = excluded.activity_type,
    context_id = excluded.context_id,
    context_name = excluded.context_name,
    context_extra = excluded.context_extra,
    is_public_context = excluded.is_public_context,
    updated_at = now();
END;
$function$;
