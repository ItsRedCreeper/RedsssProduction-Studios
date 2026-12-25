-- Canceling a pending Google link must be able to call
-- revoke_pending_google_link_sessions while the PostgREST pre-request
-- hook is still locking the rest of the API.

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
     OR path LIKE '%/rpc/revoke_pending_google_link_sessions'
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

REVOKE ALL ON FUNCTION private.enforce_confirmed_google_link() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.enforce_confirmed_google_link() TO authenticator, postgres, service_role;

NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
