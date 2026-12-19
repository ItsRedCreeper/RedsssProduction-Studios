-- Pass 29: PostgREST runs db_pre_request as anon/authenticated after the role
-- switch. Those roles could not execute the pending-link hook, so every
-- PostgREST request failed, including public password-reset.

GRANT EXECUTE ON FUNCTION private.enforce_confirmed_google_link() TO anon, authenticated, authenticator;
GRANT USAGE ON SCHEMA private TO authenticator;
