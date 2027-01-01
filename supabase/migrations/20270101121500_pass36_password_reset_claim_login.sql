-- Pass 36: bind password-reset finish/reopen to the claim lease, keep the
-- owner's current session on a self-reset, and resolve @-usernames at login.

DROP FUNCTION IF EXISTS public.claim_password_reset_request(uuid);

CREATE FUNCTION public.claim_password_reset_request(p_request_id uuid)
RETURNS TABLE(id uuid, user_id uuid, identifier text, claimed_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS DISTINCT FROM '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  IF p_request_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.password_reset_requests r
  SET
    status = 'processing',
    handled_by = auth.uid(),
    claimed_at = now()
  WHERE r.id = p_request_id
    AND (
      r.status = 'open'
      OR (
        r.status = 'processing'
        AND (
          r.claimed_at IS NULL
          OR r.claimed_at < now() - interval '2 minutes'
        )
      )
    )
  RETURNING r.id, r.user_id, r.identifier, r.claimed_at;
END;
$function$;

DROP FUNCTION IF EXISTS public.finish_password_reset_request(uuid);

CREATE FUNCTION public.finish_password_reset_request(
  p_request_id uuid,
  p_claimed_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS DISTINCT FROM '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  UPDATE public.password_reset_requests
  SET
    status = 'handled',
    handled_at = now(),
    handled_by = auth.uid()
  WHERE id = p_request_id
    AND status = 'processing'
    AND claimed_at IS NOT DISTINCT FROM p_claimed_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'claim mismatch' USING ERRCODE = '40001';
  END IF;
END;
$function$;

DROP FUNCTION IF EXISTS public.reopen_password_reset_request(uuid);

CREATE FUNCTION public.reopen_password_reset_request(
  p_request_id uuid,
  p_claimed_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS DISTINCT FROM '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  UPDATE public.password_reset_requests
  SET
    status = 'open',
    handled_by = NULL,
    handled_at = NULL,
    claimed_at = NULL
  WHERE id = p_request_id
    AND status = 'processing'
    AND claimed_at IS NOT DISTINCT FROM p_claimed_at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_login_email(p_identifier text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_raw text := trim(coalesce(p_identifier, ''));
  v_user_id uuid;
  v_matches integer;
  v_email text;
BEGIN
  IF v_raw = '' OR char_length(v_raw) > 320 THEN
    RETURN NULL;
  END IF;

  IF position('@' in v_raw) > 0 THEN
    SELECT u.email
    INTO v_email
    FROM auth.users u
    WHERE lower(u.email) = lower(v_raw)
    LIMIT 1;
    IF v_email IS NOT NULL THEN
      RETURN v_email;
    END IF;
  END IF;

  SELECT count(*)::integer
  INTO v_matches
  FROM public.profiles p
  WHERE lower(p.username) = lower(v_raw);
  IF v_matches <> 1 THEN
    RETURN NULL;
  END IF;

  SELECT p.id
  INTO v_user_id
  FROM public.profiles p
  WHERE lower(p.username) = lower(v_raw);

  SELECT u.email
  INTO v_email
  FROM auth.users u
  WHERE u.id = v_user_id;

  RETURN v_email;
END;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_user_auth_sessions_except(
  p_user_id uuid,
  p_keep_session_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  IF p_keep_session_id IS NULL THEN
    DELETE FROM auth.refresh_tokens WHERE user_id = p_user_id::text;
    DELETE FROM auth.sessions WHERE user_id = p_user_id;
    DELETE FROM public.account_active_sessions WHERE user_id = p_user_id;
    RETURN;
  END IF;

  DELETE FROM auth.refresh_tokens
  WHERE user_id = p_user_id::text
    AND session_id IS DISTINCT FROM p_keep_session_id;
  DELETE FROM auth.sessions
  WHERE user_id = p_user_id
    AND id IS DISTINCT FROM p_keep_session_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_password_reset_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_password_reset_request(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.finish_password_reset_request(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_password_reset_request(uuid, timestamptz) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.reopen_password_reset_request(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_password_reset_request(uuid, timestamptz) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.resolve_login_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(text) TO service_role;

REVOKE ALL ON FUNCTION public.revoke_user_auth_sessions_except(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_auth_sessions_except(uuid, uuid) TO service_role;
