-- Pass 27: Google↔email link confirmation must not live in user-writable metadata,
-- and Account Settings linking must be proven by a server-side intent row.

CREATE TABLE IF NOT EXISTS public.google_link_confirmations (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  confirmed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.oauth_google_link_intents (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

ALTER TABLE public.google_link_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_google_link_intents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.google_link_confirmations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.oauth_google_link_intents FROM PUBLIC, anon, authenticated;

-- Preserve already-confirmed links so existing users are not re-prompted.
INSERT INTO public.google_link_confirmations (user_id, confirmed_at)
SELECT u.id, (u.raw_user_meta_data ->> 'google_link_confirmed_at')::timestamptz
FROM auth.users u
WHERE COALESCE(u.raw_user_meta_data ->> 'google_link_confirmed_at', '') <> ''
  AND (u.raw_user_meta_data ->> 'google_link_confirmed_at') ~ '^[0-9]{4}-'
ON CONFLICT (user_id) DO NOTHING;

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

  -- Email account must clearly pre-exist the Google identity.
  IF email_created > google_created - interval '2 minutes' THEN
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

CREATE OR REPLACE FUNCTION public.confirm_google_email_link()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  INSERT INTO public.google_link_confirmations (user_id, confirmed_at)
  VALUES (uid, now())
  ON CONFLICT (user_id) DO UPDATE
    SET confirmed_at = EXCLUDED.confirmed_at;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_google_link_intent()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  INSERT INTO public.oauth_google_link_intents (user_id, expires_at)
  VALUES (uid, now() + interval '10 minutes')
  ON CONFLICT (user_id) DO UPDATE
    SET expires_at = EXCLUDED.expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_google_link_intent()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  v_expires timestamptz;
BEGIN
  IF uid IS NULL THEN
    RETURN false;
  END IF;

  DELETE FROM public.oauth_google_link_intents
  WHERE user_id = uid
  RETURNING expires_at INTO v_expires;

  RETURN v_expires IS NOT NULL AND v_expires > now();
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_google_email_link() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.begin_google_link_intent() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.consume_google_link_intent() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_google_email_link() TO authenticated;
GRANT EXECUTE ON FUNCTION public.begin_google_link_intent() TO authenticated;
GRANT EXECUTE ON FUNCTION public.consume_google_link_intent() TO authenticated;
GRANT EXECUTE ON FUNCTION public.pending_google_email_link() TO authenticated;
