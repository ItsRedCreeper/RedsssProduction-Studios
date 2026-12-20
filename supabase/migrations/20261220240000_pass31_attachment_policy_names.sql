-- storage.objects policies used unqualified `name` inside subqueries on
-- channels and dm_conversations. Those tables also have a `name` column, so
-- timeout and group checks bound to the channel or conversation title.
-- Legacy reads also skipped the uploader hide check that scoped forwards use.

DROP POLICY IF EXISTS message_attachments_delete_own ON storage.objects;
CREATE POLICY message_attachments_delete_own
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (
      (storage.foldername(objects.name))[1] = (SELECT auth.uid())::text
      AND NOT private.legacy_channel_attachment_timeout_blocks(objects.name)
    )
    OR (
      (storage.foldername(objects.name))[1] = ANY (ARRAY['c'::text, 'd'::text])
      AND (storage.foldername(objects.name))[3] = (SELECT auth.uid())::text
      AND (
        (storage.foldername(objects.name))[1] = 'd'
        OR NOT private.member_is_timed_out(
          (
            SELECT c.server_id
            FROM public.channels c
            WHERE c.id = ((storage.foldername(objects.name))[2])::uuid
          ),
          (SELECT auth.uid())
        )
      )
    )
  )
);

DROP POLICY IF EXISTS "message_attachments_read_scoped" ON storage.objects;
CREATE POLICY "message_attachments_read_scoped"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (storage.foldername(objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND (storage.foldername(objects.name))[3] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND (
    (
      (storage.foldername(objects.name))[1] = 'c'
      AND (storage.foldername(objects.name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(((storage.foldername(objects.name))[2])::uuid, 'VIEW_CHANNEL')
      AND (
        private.has_channel_permission(((storage.foldername(objects.name))[2])::uuid, 'READ_MESSAGE_HISTORY')
        OR created_at >= now() - interval '1 minute'
        OR EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE m.channel_id = ((storage.foldername(objects.name))[2])::uuid
            AND m.user_id = (SELECT auth.uid())
            AND (
              private.attachment_mentions(COALESCE(m.attachment_url, ''), objects.name)
              OR private.attachment_mentions(COALESCE(m.attachments::text, ''), objects.name)
            )
            AND (
              private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
              OR m.created_at >= now() - interval '1 minute'
            )
        )
      )
    )
    OR (
      (storage.foldername(objects.name))[1] = 'c'
      AND private.has_channel_permission(((storage.foldername(objects.name))[2])::uuid, 'VIEW_CHANNEL')
      AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.channel_id = ((storage.foldername(objects.name))[2])::uuid
          AND (
            private.attachment_mentions(COALESCE(m.attachment_url, ''), objects.name)
            OR private.attachment_mentions(COALESCE(m.attachments::text, ''), objects.name)
          )
          AND (
            private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
      )
    )
    OR (
      (storage.foldername(objects.name))[1] = 'd'
      AND is_dm_participant(((storage.foldername(objects.name))[2])::uuid)
      AND NOT private.users_are_blocked((SELECT auth.uid()), ((storage.foldername(objects.name))[3])::uuid)
      AND NOT EXISTS (
        SELECT 1
        FROM public.ignored_users iu
        WHERE iu.ignorer_id = (SELECT auth.uid())
          AND iu.ignored_id = ((storage.foldername(objects.name))[3])::uuid
      )
      AND (
        EXISTS (
          SELECT 1
          FROM public.dm_conversations convo
          WHERE convo.id = ((storage.foldername(objects.name))[2])::uuid
            AND COALESCE(convo.is_group, false) = true
        )
        OR NOT private.dm_conversation_peer_blocked(((storage.foldername(objects.name))[2])::uuid)
      )
      AND (
        (storage.foldername(objects.name))[3] = (SELECT auth.uid())::text
        OR EXISTS (
          SELECT 1
          FROM public.dm_messages dm
          WHERE dm.conversation_id = ((storage.foldername(objects.name))[2])::uuid
            AND (
              private.attachment_mentions(COALESCE(dm.attachment_url, ''), objects.name)
              OR private.attachment_mentions(COALESCE(dm.attachments::text, ''), objects.name)
            )
            AND NOT private.viewer_hides_author(dm.user_id)
        )
      )
    )
    OR (
      (storage.foldername(objects.name))[1] = ANY (ARRAY['c', 'd'])
      AND NOT private.viewer_hides_author(((storage.foldername(objects.name))[3])::uuid)
      AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.forwarded_from IS NOT NULL
          AND (
            private.attachment_mentions(COALESCE(m.attachment_url, ''), objects.name)
            OR private.attachment_mentions(COALESCE(m.attachments::text, ''), objects.name)
          )
          AND private.has_channel_permission_for((SELECT auth.uid()), m.channel_id, 'VIEW_CHANNEL')
          AND (
            private.has_channel_permission_for((SELECT auth.uid()), m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
      )
    )
    OR (
      (storage.foldername(objects.name))[1] = ANY (ARRAY['c', 'd'])
      AND NOT private.viewer_hides_author(((storage.foldername(objects.name))[3])::uuid)
      AND EXISTS (
        SELECT 1
        FROM public.dm_messages dm
        WHERE dm.forwarded_from IS NOT NULL
          AND (
            private.attachment_mentions(COALESCE(dm.attachment_url, ''), objects.name)
            OR private.attachment_mentions(COALESCE(dm.attachments::text, ''), objects.name)
          )
          AND is_dm_participant(dm.conversation_id)
          AND NOT private.viewer_hides_author(dm.user_id)
      )
    )
  )
);

DROP POLICY IF EXISTS message_attachments_read_legacy ON storage.objects;
CREATE POLICY message_attachments_read_legacy
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'message-attachments'
    AND (storage.foldername(objects.name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND coalesce(array_length(storage.foldername(objects.name), 1), 0) = 1
    AND NOT private.viewer_hides_author(((storage.foldername(objects.name))[1])::uuid)
    AND (
      EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE (
            private.attachment_mentions(coalesce(m.attachment_url, ''), objects.name)
            OR private.attachment_mentions(coalesce(m.attachments::text, ''), objects.name)
          )
          AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
          AND (
            private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND NOT private.viewer_hides_author(m.user_id)
      )
      OR EXISTS (
        SELECT 1
        FROM public.dm_messages dm
        WHERE (
            private.attachment_mentions(coalesce(dm.attachment_url, ''), objects.name)
            OR private.attachment_mentions(coalesce(dm.attachments::text, ''), objects.name)
          )
          AND public.is_dm_participant(dm.conversation_id)
          AND NOT private.viewer_hides_author(dm.user_id)
          AND NOT private.users_are_blocked(
            (SELECT auth.uid()),
            ((storage.foldername(objects.name))[1])::uuid
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.ignored_users iu
            WHERE iu.ignorer_id = (SELECT auth.uid())
              AND iu.ignored_id = ((storage.foldername(objects.name))[1])::uuid
          )
          AND (
            EXISTS (
              SELECT 1
              FROM public.dm_conversations convo
              WHERE convo.id = dm.conversation_id
                AND COALESCE(convo.is_group, false) = true
            )
            OR NOT private.dm_conversation_peer_blocked(dm.conversation_id)
          )
      )
    )
  );
