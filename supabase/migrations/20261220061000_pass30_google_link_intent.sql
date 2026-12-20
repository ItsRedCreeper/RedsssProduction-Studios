-- Pass 30: Account Settings Google linking needs a nonce, and a Google
-- auto-link onto a fresh email account must still be confirmed.

CREATE OR REPLACE FUNCTION public.begin_google_link_intent()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  v_nonce text := encode(extensions.gen_random_bytes(16), 'hex');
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

REVOKE ALL ON FUNCTION public.begin_google_link_intent() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_google_link_intent() TO authenticated;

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

  -- Google-first accounts either have no email identity or add one later.
  -- Any Google identity created after the email identity must be confirmed,
  -- including a link in the first seconds after signup.
  IF email_created >= google_created THEN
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

REVOKE ALL ON FUNCTION public.pending_google_email_link() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pending_google_email_link() TO authenticated;
