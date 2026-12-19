-- Pass 29 follow-up: DM inserts were treated as forwards, so a sender could
-- attach any channel or DM file they could read. Legacy files had the same
-- hole on DM inserts. A DM forward now has to name a source message the
-- sender can view, and only that verified forward may carry a foreign path.

ALTER TABLE public.dm_messages
  ADD COLUMN IF NOT EXISTS forwarded_from jsonb;

GRANT SELECT (forwarded_from), INSERT (forwarded_from)
  ON public.dm_messages TO authenticated;

ALTER TABLE public.dm_messages REPLICA IDENTITY FULL;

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
  -- Publish every column. REPLICA IDENTITY FULL rejects updates when the
  -- publication uses a column list, even if that list currently names every column.
  ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_messages;
END $$;

DROP TRIGGER IF EXISTS trg_dm_forwarded_from ON public.dm_messages;
CREATE TRIGGER trg_dm_forwarded_from
  BEFORE INSERT OR UPDATE OF forwarded_from
  ON public.dm_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_forwarded_from();

CREATE OR REPLACE FUNCTION public.enforce_message_attachment_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  item jsonb;
  next_items jsonb := '[]'::jsonb;
  url text;
  channel_id uuid;
  conversation_id uuid;
  is_forward boolean;
BEGIN
  IF TG_TABLE_NAME = 'messages' THEN
    channel_id := NEW.channel_id;
    conversation_id := NULL;
  ELSE
    channel_id := NULL;
    conversation_id := NEW.conversation_id;
  END IF;
  is_forward := NEW.forwarded_from IS NOT NULL;

  IF NEW.attachment_url IS NOT NULL THEN
    NEW.attachment_url := private.strip_signed_attachment_url(NEW.attachment_url);
  END IF;

  IF NEW.attachments IS NOT NULL AND jsonb_typeof(NEW.attachments) = 'array' THEN
    FOR item IN SELECT value FROM jsonb_array_elements(NEW.attachments)
    LOOP
      url := item ->> 'url';
      IF url IS NOT NULL THEN
        item := jsonb_set(item, '{url}', to_jsonb(private.strip_signed_attachment_url(url)));
      END IF;
      next_items := next_items || jsonb_build_array(item);
    END LOOP;
    NEW.attachments := next_items;
  END IF;

  IF TG_OP = 'UPDATE'
     AND private.strip_signed_attachment_url(OLD.attachment_url) IS NOT DISTINCT FROM NEW.attachment_url
     AND OLD.attachments IS NOT DISTINCT FROM NEW.attachments THEN
    RETURN NEW;
  END IF;

  IF NEW.attachment_url IS NOT NULL
     AND NOT private.attachment_path_allowed(
       NEW.attachment_url, NEW.user_id, channel_id, conversation_id, is_forward
     ) THEN
    RAISE EXCEPTION 'Attachment is not available to share';
  END IF;

  IF NEW.attachments IS NOT NULL AND jsonb_typeof(NEW.attachments) = 'array' THEN
    FOR item IN SELECT value FROM jsonb_array_elements(NEW.attachments)
    LOOP
      url := item ->> 'url';
      IF url IS NOT NULL
         AND NOT private.attachment_path_allowed(
           url, NEW.user_id, channel_id, conversation_id, is_forward
         ) THEN
        RAISE EXCEPTION 'Attachment is not available to share';
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS message_attachments_read_scoped ON storage.objects;
CREATE POLICY message_attachments_read_scoped
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'message-attachments'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (storage.foldername(name))[3] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (
      (
        (storage.foldername(name))[1] = 'c'
        AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
        AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'READ_MESSAGE_HISTORY')
          OR created_at >= now() - interval '1 minute'
        )
      )
      OR (
        (storage.foldername(name))[1] = 'c'
        AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'READ_MESSAGE_HISTORY')
          OR created_at >= now() - interval '1 minute'
        )
        AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
        AND EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE m.channel_id = ((storage.foldername(objects.name))[2])::uuid
            AND (
              private.attachment_mentions(coalesce(m.attachment_url, ''), objects.name)
              OR private.attachment_mentions(coalesce(m.attachments::text, ''), objects.name)
            )
            AND NOT private.viewer_hides_author(m.user_id)
        )
      )
      OR (
        (storage.foldername(name))[1] = 'd'
        AND public.is_dm_participant(((storage.foldername(name))[2])::uuid)
        AND NOT private.users_are_blocked((SELECT auth.uid()), ((storage.foldername(name))[3])::uuid)
        AND NOT EXISTS (
          SELECT 1
          FROM public.ignored_users iu
          WHERE iu.ignorer_id = (SELECT auth.uid())
            AND iu.ignored_id = ((storage.foldername(objects.name))[3])::uuid
        )
        AND (
          EXISTS (
            SELECT 1
            FROM public.dm_conversations d
            WHERE d.id = ((storage.foldername(objects.name))[2])::uuid
              AND coalesce(d.is_group, false) = true
          )
          OR NOT private.dm_conversation_peer_blocked(((storage.foldername(name))[2])::uuid)
        )
        AND (
          (storage.foldername(name))[3] = (SELECT auth.uid())::text
          OR EXISTS (
            SELECT 1
            FROM public.dm_messages d
            WHERE d.conversation_id = ((storage.foldername(objects.name))[2])::uuid
              AND (
                private.attachment_mentions(coalesce(d.attachment_url, ''), objects.name)
                OR private.attachment_mentions(coalesce(d.attachments::text, ''), objects.name)
              )
              AND NOT private.viewer_hides_author(d.user_id)
          )
        )
      )
      OR (
        (storage.foldername(name))[1] = ANY (ARRAY['c', 'd'])
        AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
        AND EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE m.forwarded_from IS NOT NULL
            AND (
              private.attachment_mentions(coalesce(m.attachment_url, ''), objects.name)
              OR private.attachment_mentions(coalesce(m.attachments::text, ''), objects.name)
            )
            AND private.has_channel_permission_for((SELECT auth.uid()), m.channel_id, 'VIEW_CHANNEL')
            AND (
              private.has_channel_permission_for((SELECT auth.uid()), m.channel_id, 'READ_MESSAGE_HISTORY')
              OR m.created_at >= now() - interval '1 minute'
            )
            AND NOT private.viewer_hides_author(m.user_id)
        )
      )
      OR (
        (storage.foldername(name))[1] = ANY (ARRAY['c', 'd'])
        AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
        AND EXISTS (
          SELECT 1
          FROM public.dm_messages d
          WHERE d.forwarded_from IS NOT NULL
            AND (
              private.attachment_mentions(coalesce(d.attachment_url, ''), objects.name)
              OR private.attachment_mentions(coalesce(d.attachments::text, ''), objects.name)
            )
            AND public.is_dm_participant(d.conversation_id)
            AND NOT private.viewer_hides_author(d.user_id)
        )
      )
    )
  );
