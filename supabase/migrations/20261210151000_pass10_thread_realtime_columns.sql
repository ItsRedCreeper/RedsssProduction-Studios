-- Thread realtime events must not broadcast starter message text.
-- Replica identity uses id + server_id so DELETE filters still match,
-- and the publication omits the copied thread name.

CREATE UNIQUE INDEX IF NOT EXISTS channel_threads_id_server_id_idx
  ON public.channel_threads (id, server_id);

ALTER TABLE public.channel_threads
  REPLICA IDENTITY USING INDEX channel_threads_id_server_id_idx;

ALTER PUBLICATION supabase_realtime DROP TABLE public.channel_threads;

ALTER PUBLICATION supabase_realtime ADD TABLE public.channel_threads (
  id,
  channel_id,
  server_id,
  starter_message_id,
  creator_id,
  archived,
  created_at
);
