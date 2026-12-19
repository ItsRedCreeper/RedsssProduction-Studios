-- Pass 29 follow-up: presence and timeout columns stay out of realtime, but
-- REPLICA IDENTITY FULL made every profile and membership UPDATE/DELETE fail
-- because the publication column list does not include those hidden columns.
-- Primary keys are published, so DEFAULT replica identity is enough for the
-- id / server_id / user_id filters the client already uses.

ALTER TABLE public.profiles REPLICA IDENTITY DEFAULT;
ALTER TABLE public.server_members REPLICA IDENTITY DEFAULT;
