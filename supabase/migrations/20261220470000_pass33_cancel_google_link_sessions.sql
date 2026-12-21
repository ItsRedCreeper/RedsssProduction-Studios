-- Canceling a pending Google link must drop sessions created by that Google
-- login. Local sign-out alone leaves the Google browser signed in, and after
-- unlink pending_google_email_link() is false so that leftover session can
-- enter the app and take the seat.
--
-- Keep the current session so unlink and local sign-out can finish. Older
-- password sessions created before the Google identity stay alive.

CREATE OR REPLACE FUNCTION public.revoke_pending_google_link_sessions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_session uuid;
  v_google_created timestamptz;
  v_deleted integer := 0;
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

  BEGIN
    v_session := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_session := NULL;
  END;

  IF v_session IS NULL THEN
    RAISE EXCEPTION 'Could not verify the current session';
  END IF;

  DELETE FROM auth.refresh_tokens rt
  WHERE rt.user_id = v_uid::text
    AND rt.session_id IN (
      SELECT s.id
      FROM auth.sessions s
      WHERE s.user_id = v_uid
        AND s.created_at >= v_google_created
        AND s.id IS DISTINCT FROM v_session
    );

  DELETE FROM auth.sessions s
  WHERE s.user_id = v_uid
    AND s.created_at >= v_google_created
    AND s.id IS DISTINCT FROM v_session;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_pending_google_link_sessions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_pending_google_link_sessions() TO authenticated, service_role;
