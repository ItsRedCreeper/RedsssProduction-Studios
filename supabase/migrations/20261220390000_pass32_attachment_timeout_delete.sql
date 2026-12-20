-- Scoped channel attachment deletes looked up channels through the caller's
-- SELECT policy. After View Channel was lost, server_id came back NULL and
-- member_is_timed_out(NULL) failed open. Resolve the server with a definer
-- helper and fail closed when the channel cannot be resolved.

CREATE OR REPLACE FUNCTION private.channel_server_id(p_channel_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT c.server_id
  FROM public.channels c
  WHERE c.id = p_channel_id;
$$;

REVOKE ALL ON FUNCTION private.channel_server_id(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.channel_server_id(uuid) TO authenticated, service_role;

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
        OR (
          private.channel_server_id(((storage.foldername(objects.name))[2])::uuid) IS NOT NULL
          AND NOT private.member_is_timed_out(
            private.channel_server_id(((storage.foldername(objects.name))[2])::uuid),
            (SELECT auth.uid())
          )
        )
      )
    )
  )
);

DROP POLICY IF EXISTS "message_attachments_upload_scoped" ON storage.objects;
CREATE POLICY "message_attachments_upload_scoped"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'message-attachments'
  AND POSITION('..' IN objects.name) = 0
  AND (
    (
      (storage.foldername(objects.name))[1] = 'c'
      AND (storage.foldername(objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(objects.name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(((storage.foldername(objects.name))[2])::uuid, 'ATTACH_FILES')
      AND private.has_channel_permission(((storage.foldername(objects.name))[2])::uuid, 'SEND_MESSAGES')
      AND private.channel_server_id(((storage.foldername(objects.name))[2])::uuid) IS NOT NULL
      AND NOT private.member_is_timed_out(
        private.channel_server_id(((storage.foldername(objects.name))[2])::uuid),
        (SELECT auth.uid())
      )
    )
    OR (
      (storage.foldername(objects.name))[1] = 'd'
      AND (storage.foldername(objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(objects.name))[3] = (SELECT auth.uid())::text
      AND EXISTS (
        SELECT 1 FROM public.dm_participants p
        WHERE p.conversation_id = ((storage.foldername(objects.name))[2])::uuid
          AND p.user_id = (SELECT auth.uid())
          AND COALESCE(p.hidden, false) = false
      )
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = ((storage.foldername(objects.name))[2])::uuid
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(((storage.foldername(objects.name))[2])::uuid)
      )
    )
  )
);
