-- A pending Google link is only locked while the Google identity exists.
-- Client unlinkIdentity() dropped that identity without signing the session
-- out, so the leftover JWT could enter the app. Cancel now unlinks and
-- revokes every session in one RPC, and raw Google unlinks stay blocked
-- while the link is pending.

CREATE OR REPLACE FUNCTION private.enforce_pending_google_identity_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF OLD.provider IS DISTINCT FROM 'google' THEN
    RETURN OLD;
  END IF;
  IF current_setting('app.cancel_pending_google_link', true) = '1' THEN
    RETURN OLD;
  END IF;
  IF private.user_has_pending_google_link(OLD.user_id) THEN
    RAISE EXCEPTION 'Confirm Google account link first'
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_pending_google_identity_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_pending_google_identity_delete ON auth.identities;
CREATE TRIGGER trg_enforce_pending_google_identity_delete
  BEFORE DELETE ON auth.identities
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_pending_google_identity_delete();

CREATE OR REPLACE FUNCTION public.cancel_pending_google_link()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_google_created timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  IF NOT public.pending_google_email_link() THEN
    RAISE EXCEPTION 'No pending Google link';
  END IF;

  SELECT i.created_at INTO v_google_created
  FROM auth.identities i
  WHERE i.user_id = v_uid
    AND i.provider = 'google'
  ORDER BY i.created_at DESC
  LIMIT 1;

  IF v_google_created IS NULL THEN
    RAISE EXCEPTION 'No pending Google link';
  END IF;

  DELETE FROM auth.refresh_tokens rt
  WHERE rt.user_id = v_uid::text
    AND rt.session_id IN (
      SELECT s.id
      FROM auth.sessions s
      WHERE s.user_id = v_uid
        AND s.created_at >= v_google_created
    );

  DELETE FROM auth.sessions s
  WHERE s.user_id = v_uid
    AND s.created_at >= v_google_created;

  PERFORM set_config('app.cancel_pending_google_link', '1', true);

  DELETE FROM auth.identities
  WHERE user_id = v_uid
    AND provider = 'google';

  UPDATE auth.users u
  SET raw_app_meta_data =
    jsonb_set(
      jsonb_set(
        coalesce(u.raw_app_meta_data, '{}'::jsonb),
        '{providers}',
        coalesce(
          (
            SELECT jsonb_agg(to_jsonb(i.provider) ORDER BY i.provider)
            FROM auth.identities i
            WHERE i.user_id = u.id
          ),
          '[]'::jsonb
        )
      ),
      '{provider}',
      to_jsonb(
        coalesce(
          (
            SELECT i.provider
            FROM auth.identities i
            WHERE i.user_id = u.id
            ORDER BY i.created_at ASC
            LIMIT 1
          ),
          'email'
        )
      )
    )
  WHERE u.id = v_uid;

  DELETE FROM auth.refresh_tokens
  WHERE user_id = v_uid::text;

  DELETE FROM auth.sessions
  WHERE user_id = v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_pending_google_link() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_pending_google_link() TO authenticated, service_role;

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
     OR path LIKE '%/rpc/cancel_pending_google_link'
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
