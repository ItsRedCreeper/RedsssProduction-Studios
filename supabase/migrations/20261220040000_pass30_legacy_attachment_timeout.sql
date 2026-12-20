-- Pass 30 follow-up: timed-out members could still delete legacy channel
-- attachments, and a non-storage URL made the mention check return NULL.

CREATE OR REPLACE FUNCTION private.url_matches_attachment_path(p_url text, p_path text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    p_path IS NOT NULL
    AND length(p_path) > 0
    AND (
      p_url = p_path
      OR private.attachment_storage_path(p_url) = p_path
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION private.legacy_channel_attachment_timeout_blocks(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_name IS NULL OR p_name = '' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.messages m
    JOIN public.channels c ON c.id = m.channel_id
    WHERE (
      position(p_name IN COALESCE(m.attachment_url, '')) > 0
      OR position(p_name IN COALESCE(m.attachments::text, '')) > 0
    )
    AND (
      private.attachment_mentions(COALESCE(m.attachment_url, ''), p_name)
      OR private.attachment_mentions(COALESCE(m.attachments::text, ''), p_name)
    )
    AND private.member_is_timed_out(c.server_id, v_uid)
  );
END;
$$;

REVOKE ALL ON FUNCTION private.legacy_channel_attachment_timeout_blocks(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.legacy_channel_attachment_timeout_blocks(text) TO authenticated;

DROP POLICY IF EXISTS message_attachments_delete_own ON storage.objects;
CREATE POLICY message_attachments_delete_own
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      AND NOT private.legacy_channel_attachment_timeout_blocks(name)
    )
    OR (
      (storage.foldername(name))[1] = ANY (ARRAY['c'::text, 'd'::text])
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND (
        (storage.foldername(name))[1] = 'd'
        OR NOT private.member_is_timed_out(
          (
            SELECT c.server_id
            FROM public.channels c
            WHERE c.id = ((storage.foldername(name))[2])::uuid
          ),
          (SELECT auth.uid())
        )
      )
    )
  )
);
