-- Pass 8 residual hardening:
-- 1) Active bans block all server_members INSERT (public Discover + invite)
-- 2) ensure_dm_conversation respects ignore list
-- 3) create_notification allowlists client types + relationship
-- 4) Missed-call system DMs only via SECURITY DEFINER helper

-- ---------------------------------------------------------------------------
-- 1) Ban gate on membership insert
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_server_member_not_banned()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = NEW.server_id
      AND b.user_id = NEW.user_id
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RAISE EXCEPTION 'You are banned from this server';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_server_member_not_banned ON public.server_members;
CREATE TRIGGER trg_enforce_server_member_not_banned
BEFORE INSERT ON public.server_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_server_member_not_banned();

-- ---------------------------------------------------------------------------
-- 2) Ignore blocks opening / unhiding 1:1 DMs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_dm_conversation(other_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  me uuid := auth.uid();
  convo uuid;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF other_user_id IS NULL OR other_user_id = me THEN
    RAISE EXCEPTION 'invalid peer';
  END IF;
  IF public.are_users_blocked(me, other_user_id) THEN
    RAISE EXCEPTION 'cannot message blocked user';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ignored_users i
    WHERE (i.ignorer_id = me AND i.ignored_id = other_user_id)
       OR (i.ignorer_id = other_user_id AND i.ignored_id = me)
  ) THEN
    RAISE EXCEPTION 'cannot message ignored user';
  END IF;
  convo := private.ensure_dm_conversation(me, other_user_id);
  UPDATE public.dm_participants
    SET hidden = false
  WHERE conversation_id = convo
    AND user_id = me;
  RETURN convo;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3) Notification spam: allowlist client-callable types
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_notification(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_body text DEFAULT NULL,
  p_link text DEFAULT NULL,
  p_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
  v_uid uuid := auth.uid();
  v_actor text;
  v_type text := COALESCE(p_type, 'generic');
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid target';
  END IF;

  IF v_uid IS NOT NULL THEN
    v_actor := p_meta ->> 'actor_id';
    IF v_actor IS NOT NULL AND v_actor IS DISTINCT FROM v_uid::text THEN
      RAISE EXCEPTION 'notification actor mismatch';
    END IF;
    IF v_actor IS NULL THEN
      p_meta := jsonb_set(COALESCE(p_meta, '{}'::jsonb), '{actor_id}', to_jsonb(v_uid::text));
    END IF;
    IF p_user_id = v_uid THEN
      RAISE EXCEPTION 'cannot notify self via client';
    END IF;

    -- Client callers may only emit friend-edge notifications (mentions/replies
    -- go through dedicated SECURITY DEFINER helpers that insert directly).
    IF v_type NOT IN ('friend_declined', 'friend_removed') THEN
      RAISE EXCEPTION 'notification type not allowed';
    END IF;
    IF public.are_users_blocked(v_uid, p_user_id) THEN
      RAISE EXCEPTION 'blocked';
    END IF;
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, link, meta)
  VALUES (
    p_user_id,
    v_type,
    COALESCE(p_title, ''),
    p_body,
    p_link,
    COALESCE(p_meta, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_notification(uuid, text, text, text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_notification(uuid, text, text, text, text, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, text, text, text, text, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) Missed-call system DMs via helper only
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_dm_message_no_client_system()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF COALESCE(NEW.is_system, false)
     AND current_setting('app.system_message', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Cannot forge system DM messages';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.insert_missed_call_dm(
  p_conversation_id uuid,
  p_content text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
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
    WHERE dp.conversation_id = p_conversation_id AND dp.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not a participant';
  END IF;

  PERFORM set_config('app.system_message', '1', true);
  INSERT INTO public.dm_messages (
    conversation_id, user_id, content, is_system, pinned
  ) VALUES (
    p_conversation_id, v_uid, p_content, true, false
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.insert_missed_call_dm(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.insert_missed_call_dm(uuid, text) TO authenticated;
