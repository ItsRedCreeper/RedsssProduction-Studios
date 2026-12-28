-- Pass 36: recover stale processing password-reset rows, and resolve
-- username sign-in without exposing the account email to the browser.

ALTER TABLE public.password_reset_requests
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

CREATE OR REPLACE FUNCTION public.claim_password_reset_request(p_request_id uuid)
RETURNS TABLE(id uuid, user_id uuid, identifier text)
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
  RETURNING r.id, r.user_id, r.identifier;
END;
$function$;

CREATE OR REPLACE FUNCTION public.list_open_password_reset_requests()
RETURNS TABLE(id uuid, user_id uuid, identifier text, status text, created_at timestamp with time zone, username text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
     OR (
       r.status = 'processing'
       AND (
         r.claimed_at IS NULL
         OR r.claimed_at < now() - interval '2 minutes'
       )
     )
  ORDER BY r.created_at ASC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reopen_password_reset_request(p_request_id uuid)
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
    AND status = 'processing';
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
    RETURN v_email;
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

REVOKE ALL ON FUNCTION public.claim_password_reset_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_password_reset_request(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.list_open_password_reset_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_open_password_reset_requests() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.reopen_password_reset_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_password_reset_request(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.resolve_login_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(text) TO service_role;
