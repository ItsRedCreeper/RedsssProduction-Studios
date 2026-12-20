-- A leftover 1:1 session kept the crashed caller's started_by, so a reverse
-- Start Call rang locally while invite/accept/recover/missed-call still
-- treated the original starter as the caller. Reclaim a stale 1:1 session
-- when no other seat has heartbeated in 50 seconds.

CREATE OR REPLACE FUNCTION public.dm_call_sessions_preserve_starter()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND current_setting('app.dm_call_reclaim', true) IS DISTINCT FROM '1' THEN
    NEW.started_by := OLD.started_by;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.stamp_call_session_timestamps()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := timezone('utc', now());
  ELSIF current_setting('app.dm_call_reclaim', true) = '1' THEN
    NEW.created_at := timezone('utc', now());
  ELSE
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.ensure_dm_call_session(
  p_conversation_id uuid,
  p_with_video boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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

  IF NOT COALESCE(v_group, false)
     AND EXISTS (
       SELECT 1
       FROM public.dm_call_sessions s
       WHERE s.conversation_id = p_conversation_id
         AND s.started_by IS DISTINCT FROM me
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.dm_call_participants cp
       WHERE cp.conversation_id = p_conversation_id
         AND cp.user_id <> me
         AND COALESCE(cp.updated_at, cp.joined_at)
           > timezone('utc', now()) - interval '50 seconds'
     ) THEN
    PERFORM set_config('app.dm_call_reclaim', '1', true);
    UPDATE public.dm_call_sessions
    SET started_by = me,
        created_at = timezone('utc', now()),
        updated_at = timezone('utc', now())
    WHERE conversation_id = p_conversation_id;
    DELETE FROM public.dm_call_participants
    WHERE conversation_id = p_conversation_id
      AND user_id <> me
      AND COALESCE(updated_at, joined_at)
        <= timezone('utc', now()) - interval '50 seconds';
  END IF;
END;
$$;
