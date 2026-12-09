-- True when Google was just auto-linked onto a pre-existing email/password account
-- and the user has not confirmed that link yet (user_metadata.google_link_confirmed_at).
CREATE OR REPLACE FUNCTION public.pending_google_email_link()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
DECLARE
  uid uuid := auth.uid();
  email_created timestamptz;
  google_created timestamptz;
  confirmed_raw text;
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

  -- Google identity must be brand-new; email account must clearly pre-exist.
  IF google_created <= now() - interval '15 minutes' THEN
    RETURN false;
  END IF;
  IF email_created > google_created - interval '2 minutes' THEN
    RETURN false;
  END IF;

  SELECT u.raw_user_meta_data ->> 'google_link_confirmed_at'
  INTO confirmed_raw
  FROM auth.users u
  WHERE u.id = uid;

  IF confirmed_raw IS NOT NULL AND length(trim(confirmed_raw)) > 0 THEN
    BEGIN
      confirmed_at := confirmed_raw::timestamptz;
      -- Already confirmed for this (or a later) Google identity.
      IF confirmed_at >= google_created THEN
        RETURN false;
      END IF;
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.pending_google_email_link() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pending_google_email_link() TO authenticated;
