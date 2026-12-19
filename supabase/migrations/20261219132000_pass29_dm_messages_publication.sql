-- The DM forward column was added to a column-list publication while
-- dm_messages uses REPLICA IDENTITY FULL. That combination rejects every
-- DM update and delete. Publish the whole row, which has no hidden columns.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'dm_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.dm_messages;
  END IF;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_messages;
END $$;

ALTER TABLE public.dm_messages REPLICA IDENTITY FULL;
