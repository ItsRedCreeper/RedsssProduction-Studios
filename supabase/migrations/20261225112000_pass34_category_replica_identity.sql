-- P34-148 unpublished permission_overrides, but channel_categories still used
-- REPLICA IDENTITY FULL. Postgres then rejects every category UPDATE/DELETE
-- because the replica-identity columns are not all in the publication.
-- Keep id + server_id so server_id=eq. DELETE filters still match.

CREATE UNIQUE INDEX IF NOT EXISTS channel_categories_id_server_id_idx
  ON public.channel_categories (id, server_id);

ALTER TABLE public.channel_categories
  REPLICA IDENTITY USING INDEX channel_categories_id_server_id_idx;
