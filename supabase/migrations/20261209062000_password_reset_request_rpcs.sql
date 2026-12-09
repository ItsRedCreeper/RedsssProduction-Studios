-- Password reset request RPCs so submit/list/claim work without the service-role
-- Data API client. Generate still uses Auth Admin API for set-password.

CREATE OR REPLACE FUNCTION public.submit_password_reset_request(p_identifier text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_raw text := trim(coalesce(p_identifier, ''));
  v_user_id uuid;
BEGIN
  IF v_raw = '' OR char_length(v_raw) > 320 THEN
    RETURN;
  END IF;

  IF position('@' in v_raw) > 0 THEN
    SELECT u.id
    INTO v_user_id
    FROM auth.users u
    WHERE lower(u.email) = lower(v_raw)
    LIMIT 1;
  END IF;

  IF v_user_id IS NULL THEN
    SELECT p.id
    INTO v_user_id
    FROM public.profiles p
    WHERE lower(p.username) = lower(v_raw)
    LIMIT 1;
  END IF;

  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  BEGIN
    INSERT INTO public.password_reset_requests (user_id, identifier, status)
    VALUES (v_user_id, left(v_raw, 320), 'open');
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_password_reset_request(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_password_reset_request(text)
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_open_password_reset_requests()
RETURNS TABLE (
  id uuid,
  user_id uuid,
  identifier text,
  status text,
  created_at timestamptz,
  username text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.user_id,
    r.identifier,
    r.status,
    r.created_at,
    p.username
  FROM public.password_reset_requests r
  LEFT JOIN public.profiles p ON p.id = r.user_id
  WHERE r.status = 'open'
  ORDER BY r.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_open_password_reset_requests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_open_password_reset_requests()
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.claim_password_reset_request(p_request_id uuid)
RETURNS TABLE (
  id uuid,
  user_id uuid,
  identifier text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    handled_by = auth.uid()
  WHERE r.id = p_request_id
    AND r.status = 'open'
  RETURNING r.id, r.user_id, r.identifier;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_password_reset_request(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_password_reset_request(uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finish_password_reset_request(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    AND status = 'processing';
END;
$$;

REVOKE ALL ON FUNCTION public.finish_password_reset_request(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finish_password_reset_request(uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reopen_password_reset_request(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;

  UPDATE public.password_reset_requests
  SET
    status = 'open',
    handled_by = NULL,
    handled_at = NULL
  WHERE id = p_request_id
    AND status = 'processing';
END;
$$;

REVOKE ALL ON FUNCTION public.reopen_password_reset_request(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reopen_password_reset_request(uuid)
  TO authenticated, service_role;
