-- Clients could write user_activity directly and bypass the privacy rewrite
-- in set_user_activity. Friend reads go through get_user_activities, so a
-- direct write could publish private channel names and private server names.

REVOKE INSERT, UPDATE ON public.user_activity FROM anon, authenticated;

DROP POLICY IF EXISTS "user_activity_upsert_own" ON public.user_activity;
DROP POLICY IF EXISTS "user_activity_update_own" ON public.user_activity;
