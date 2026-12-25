-- Pass 35: PostgREST runs db_pre_request as anon/authenticated after the role
-- switch. Pass 34 revoked those EXECUTE grants, so every Data API call failed,
-- including public password-reset.

GRANT EXECUTE ON FUNCTION private.enforce_confirmed_google_link() TO anon, authenticated, authenticator;

NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
