-- Idempotent Funder tag grant for profiles.profile_tags
CREATE OR REPLACE FUNCTION public.grant_funder_profile_tag(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.profiles
  SET profile_tags = array_append(COALESCE(profile_tags, '{}'::text[]), 'funder')
  WHERE id = p_user_id
    AND NOT (COALESCE(profile_tags, '{}'::text[]) @> ARRAY['funder']::text[]);

  -- true if already had it or just granted
  RETURN EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_user_id
      AND COALESCE(profile_tags, '{}'::text[]) @> ARRAY['funder']::text[]
  );
END;
$$;

REVOKE ALL ON FUNCTION public.grant_funder_profile_tag(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.grant_funder_profile_tag(uuid) TO service_role;

-- Resolve auth user by email for guest Checkout matching
CREATE OR REPLACE FUNCTION public.resolve_auth_user_id_by_email(p_email text)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
STABLE
AS $$
  SELECT id
  FROM auth.users
  WHERE p_email IS NOT NULL
    AND length(trim(p_email)) > 0
    AND lower(email) = lower(trim(p_email))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_auth_user_id_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_auth_user_id_by_email(text) TO service_role;

-- Auto-grant Funder when any contribution is recorded
CREATE OR REPLACE FUNCTION public.funding_contribution_grant_funder()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.grant_funder_profile_tag(NEW.user_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS funding_contribution_grant_funder ON public.funding_contributions;
CREATE TRIGGER funding_contribution_grant_funder
AFTER INSERT ON public.funding_contributions
FOR EACH ROW
EXECUTE FUNCTION public.funding_contribution_grant_funder();
