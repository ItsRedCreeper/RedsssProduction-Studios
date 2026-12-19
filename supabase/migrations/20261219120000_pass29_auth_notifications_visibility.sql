-- Pass 29: leftover Google-link intent must not confirm a later login,
-- pending links cannot rewrite the public profile, and inbox rows follow
-- current message / friend-request visibility.

ALTER TABLE public.oauth_google_link_intents
  ADD COLUMN IF NOT EXISTS nonce text;

UPDATE public.oauth_google_link_intents
SET nonce = encode(gen_random_bytes(16), 'hex')
WHERE nonce IS NULL;

ALTER TABLE public.oauth_google_link_intents
  ALTER COLUMN nonce SET NOT NULL;

DROP FUNCTION IF EXISTS public.begin_google_link_intent();
DROP FUNCTION IF EXISTS public.consume_google_link_intent();

CREATE OR REPLACE FUNCTION public.begin_google_link_intent()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  v_nonce text := encode(gen_random_bytes(16), 'hex');
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  INSERT INTO public.oauth_google_link_intents (user_id, expires_at, nonce)
  VALUES (uid, now() + interval '10 minutes', v_nonce)
  ON CONFLICT (user_id) DO UPDATE
    SET expires_at = EXCLUDED.expires_at,
        nonce = EXCLUDED.nonce;

  RETURN v_nonce;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_google_link_intent(p_nonce text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  v_expires timestamptz;
  v_nonce text;
BEGIN
  IF uid IS NULL OR p_nonce IS NULL OR length(p_nonce) < 16 THEN
    RETURN false;
  END IF;

  DELETE FROM public.oauth_google_link_intents
  WHERE user_id = uid
  RETURNING expires_at, nonce INTO v_expires, v_nonce;

  RETURN v_expires IS NOT NULL
    AND v_expires > now()
    AND v_nonce = p_nonce;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_google_link_intent()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RETURN;
  END IF;
  DELETE FROM public.oauth_google_link_intents WHERE user_id = uid;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_google_link_intent() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.consume_google_link_intent(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clear_google_link_intent() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_google_link_intent() TO authenticated;
GRANT EXECUTE ON FUNCTION public.consume_google_link_intent(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_google_link_intent() TO authenticated;

CREATE OR REPLACE FUNCTION public.pending_google_email_link()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'auth', 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  email_created timestamptz;
  google_created timestamptz;
  confirmed_at timestamptz;
BEGIN
  IF uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.created_at INTO email_created
  FROM auth.identities i
  WHERE i.user_id = uid AND i.provider = 'email'
  ORDER BY i.created_at ASC
  LIMIT 1;

  SELECT i.created_at INTO google_created
  FROM auth.identities i
  WHERE i.user_id = uid AND i.provider = 'google'
  ORDER BY i.created_at DESC
  LIMIT 1;

  IF email_created IS NULL OR google_created IS NULL THEN
    RETURN false;
  END IF;

  -- Clock-skew only. A same-minute Google auto-link onto an email account
  -- still has to be confirmed. Google-first signups create Google first.
  IF email_created > google_created - interval '5 seconds' THEN
    RETURN false;
  END IF;

  SELECT c.confirmed_at INTO confirmed_at
  FROM public.google_link_confirmations c
  WHERE c.user_id = uid;

  IF confirmed_at IS NOT NULL AND confirmed_at >= google_created THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_confirmed_google_link()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  path text := coalesce(current_setting('request.path', true), '');
  method text := upper(coalesce(current_setting('request.method', true), ''));
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  IF NOT public.pending_google_email_link() THEN
    RETURN;
  END IF;

  -- Confirm / cancel / session bookkeeping and the callback profile insert.
  IF path LIKE '%/rpc/pending_google_email_link'
     OR path LIKE '%/rpc/confirm_google_email_link'
     OR path LIKE '%/rpc/consume_google_link_intent'
     OR path LIKE '%/rpc/clear_google_link_intent'
     OR path LIKE '%/rpc/claim_account_session'
     OR path LIKE '%/rpc/release_account_session'
     OR path LIKE '%/rpc/heartbeat_account_session'
     OR (
       (path LIKE '%/profiles' OR path LIKE '%/profiles?%')
       AND method IN ('GET', 'HEAD', 'POST', '')
     )
  THEN
    RETURN;
  END IF;

  RAISE EXCEPTION 'Confirm Google account link first'
    USING ERRCODE = '42501';
END;
$$;

DROP POLICY IF EXISTS pass28_pending_google_lock ON public.profiles;
DROP POLICY IF EXISTS pass29_pending_google_profile_select ON public.profiles;
DROP POLICY IF EXISTS pass29_pending_google_profile_insert ON public.profiles;
DROP POLICY IF EXISTS pass29_pending_google_profile_update ON public.profiles;
DROP POLICY IF EXISTS pass29_pending_google_profile_delete ON public.profiles;

CREATE POLICY pass29_pending_google_profile_select
  ON public.profiles
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR NOT public.pending_google_email_link()
  );

CREATE POLICY pass29_pending_google_profile_insert
  ON public.profiles
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    id = (SELECT auth.uid())
    OR NOT public.pending_google_email_link()
  );

CREATE POLICY pass29_pending_google_profile_update
  ON public.profiles
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (NOT public.pending_google_email_link())
  WITH CHECK (NOT public.pending_google_email_link());

CREATE POLICY pass29_pending_google_profile_delete
  ON public.profiles
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (NOT public.pending_google_email_link());

CREATE OR REPLACE FUNCTION private.notification_still_visible(n public.notifications)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  message_id uuid;
  actor_id uuid;
BEGIN
  IF n.type IN ('mention', 'reply') THEN
    IF coalesce(n.meta ->> 'message_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    message_id := (n.meta ->> 'message_id')::uuid;
    IF coalesce(n.meta ->> 'conversation_id', '') <> '' THEN
      RETURN EXISTS (
        SELECT 1 FROM public.dm_messages m WHERE m.id = message_id
      );
    END IF;
    RETURN EXISTS (
      SELECT 1 FROM public.messages m WHERE m.id = message_id
    );
  END IF;

  IF n.type = 'friend_request' THEN
    IF coalesce(n.meta ->> 'actor_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    actor_id := (n.meta ->> 'actor_id')::uuid;
    RETURN EXISTS (
      SELECT 1
      FROM public.friends f
      WHERE f.status = 'pending'
        AND f.user_id = actor_id
        AND f.friend_id = n.user_id
    );
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION private.notification_still_visible(public.notifications) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.notification_still_visible(public.notifications) TO authenticated;

DROP POLICY IF EXISTS "Users read own notifications" ON public.notifications;
CREATE POLICY "Users read own notifications"
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND private.notification_still_visible(notifications)
  );

CREATE OR REPLACE FUNCTION private.drop_stale_friend_request_notifications()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM 'pending') THEN
    DELETE FROM public.notifications
    WHERE type = 'friend_request'
      AND user_id = OLD.friend_id
      AND meta ->> 'actor_id' = OLD.user_id::text;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_drop_stale_friend_request_notifications ON public.friends;
CREATE TRIGGER trg_drop_stale_friend_request_notifications
AFTER UPDATE OR DELETE ON public.friends
FOR EACH ROW
EXECUTE FUNCTION private.drop_stale_friend_request_notifications();
