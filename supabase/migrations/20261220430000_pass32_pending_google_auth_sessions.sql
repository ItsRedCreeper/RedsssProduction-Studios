-- GoTrue updates auth.users as supabase_auth_admin and does not set the user
-- JWT, so the previous pending-link trigger never fired. Block password and
-- email changes for pending Google links except an in-flight owner reset.
-- Self-service password change also revokes every other Auth session.

CREATE OR REPLACE FUNCTION private.enforce_pending_google_auth_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.encrypted_password IS NOT DISTINCT FROM OLD.encrypted_password
     AND NEW.email IS NOT DISTINCT FROM OLD.email THEN
    RETURN NEW;
  END IF;

  IF private.user_has_pending_google_link(NEW.id) THEN
    -- Owner Generate claims the request first, then sets a temporary password.
    IF EXISTS (
      SELECT 1
      FROM public.password_reset_requests r
      WHERE r.user_id = NEW.id
        AND r.status = 'processing'
    ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Confirm Google account link first';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_other_auth_sessions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_session uuid;
  v_deleted integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_session := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_session := NULL;
  END;

  IF v_session IS NULL THEN
    RAISE EXCEPTION 'Could not verify the current session';
  END IF;

  DELETE FROM auth.refresh_tokens
  WHERE user_id = v_uid::text
    AND session_id IS DISTINCT FROM v_session;

  DELETE FROM auth.sessions
  WHERE user_id = v_uid
    AND id IS DISTINCT FROM v_session;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  IF EXISTS (
    SELECT 1
    FROM auth.sessions s
    WHERE s.user_id = v_uid
      AND s.id IS DISTINCT FROM v_session
  ) THEN
    RAISE EXCEPTION 'Could not sign out other sessions';
  END IF;

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_other_auth_sessions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_other_auth_sessions() TO authenticated, service_role;
