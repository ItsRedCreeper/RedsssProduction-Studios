-- Close attachment re-share leaks, preview channels hidden from @everyone,
-- and world-readable private server assets.

CREATE OR REPLACE FUNCTION private.attachment_mentions(haystack text, path text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  idx integer;
  nxt text;
  rest text;
BEGIN
  IF haystack IS NULL OR path IS NULL OR path = '' THEN
    RETURN false;
  END IF;
  rest := haystack;
  idx := position(path IN rest);
  WHILE idx > 0 LOOP
    nxt := substr(rest, idx + char_length(path), 1);
    IF nxt = '' OR nxt IN ('?', '"', '''', ' ', ',', '}', ']', '&') THEN
      RETURN true;
    END IF;
    rest := substr(rest, idx + 1);
    idx := position(path IN rest);
  END LOOP;
  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION private.attachment_mentions(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.attachment_mentions(text, text) TO authenticated, anon, service_role;

CREATE OR REPLACE FUNCTION private.attachment_path_allowed(
  p_url text,
  p_user_id uuid,
  p_channel_id uuid,
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  path text;
  parts text[];
  uploader text;
  scope_id uuid;
BEGIN
  IF p_url IS NULL OR length(p_url) = 0 THEN
    RETURN true;
  END IF;
  path := private.attachment_storage_path(p_url);
  IF path IS NULL THEN
    RETURN position('/message-attachments/' IN p_url) = 0;
  END IF;
  IF path LIKE '%..%' OR left(path, 1) = '/' THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'message-attachments' AND o.name = path
  ) THEN
    RETURN false;
  END IF;

  parts := string_to_array(path, '/');
  IF parts[1] IN ('c', 'd') THEN
    uploader := parts[3];
  ELSE
    uploader := parts[1];
  END IF;

  IF uploader = p_user_id::text THEN
    RETURN true;
  END IF;

  IF parts[1] = 'c' AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF private.has_channel_permission_for(p_user_id, scope_id, 'VIEW_CHANNEL')
       AND NOT private.viewer_hides_author(NULLIF(uploader, '')::uuid) THEN
      RETURN true;
    END IF;
  END IF;

  IF parts[1] = 'd' AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF public.is_dm_participant(scope_id)
       AND NOT private.users_are_blocked(p_user_id, NULLIF(uploader, '')::uuid)
       AND NOT EXISTS (
         SELECT 1 FROM public.ignored_users iu
         WHERE iu.ignorer_id = p_user_id
           AND iu.ignored_id = NULLIF(uploader, '')::uuid
       ) THEN
      RETURN true;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE (
      private.attachment_mentions(coalesce(m.attachment_url, ''), path)
      OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
    )
    AND private.has_channel_permission_for(p_user_id, m.channel_id, 'VIEW_CHANNEL')
    AND NOT private.viewer_hides_author(m.user_id)
    AND NOT private.viewer_hides_author(NULLIF(uploader, '')::uuid)
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.dm_messages d
    WHERE (
      private.attachment_mentions(coalesce(d.attachment_url, ''), path)
      OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
    )
    AND public.is_dm_participant(d.conversation_id)
    AND NOT private.viewer_hides_author(d.user_id)
    AND NOT private.viewer_hides_author(NULLIF(uploader, '')::uuid)
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

DROP POLICY IF EXISTS "message_attachments_read_scoped" ON storage.objects;
CREATE POLICY "message_attachments_read_scoped"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'c'
      AND private.has_channel_permission((NULLIF((storage.foldername(name))[2], ''))::uuid, 'VIEW_CHANNEL')
      AND (
        private.has_channel_permission((NULLIF((storage.foldername(name))[2], ''))::uuid, 'READ_MESSAGE_HISTORY')
        OR created_at >= (now() - interval '1 minute')
        OR (storage.foldername(name))[3] = (SELECT auth.uid())::text
      )
      AND NOT private.viewer_hides_author((NULLIF((storage.foldername(name))[3], ''))::uuid)
      AND (
        (storage.foldername(name))[3] = (SELECT auth.uid())::text
        OR EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE (
            private.attachment_mentions(coalesce(m.attachment_url, ''), storage.objects.name)
            OR private.attachment_mentions(coalesce(m.attachments::text, ''), storage.objects.name)
          )
          AND NOT private.viewer_hides_author(m.user_id)
        )
        OR EXISTS (
          SELECT 1
          FROM public.dm_messages d
          WHERE (
            private.attachment_mentions(coalesce(d.attachment_url, ''), storage.objects.name)
            OR private.attachment_mentions(coalesce(d.attachments::text, ''), storage.objects.name)
          )
          AND NOT private.viewer_hides_author(d.user_id)
        )
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND public.is_dm_participant((NULLIF((storage.foldername(name))[2], ''))::uuid)
      AND NOT private.users_are_blocked((SELECT auth.uid()), (NULLIF((storage.foldername(name))[3], ''))::uuid)
      AND NOT EXISTS (
        SELECT 1 FROM public.ignored_users iu
        WHERE iu.ignorer_id = (SELECT auth.uid())
          AND iu.ignored_id = (NULLIF((storage.foldername(name))[3], ''))::uuid
      )
      AND (
        (storage.foldername(name))[3] = (SELECT auth.uid())::text
        OR EXISTS (
          SELECT 1
          FROM public.dm_messages d
          WHERE (
            private.attachment_mentions(coalesce(d.attachment_url, ''), storage.objects.name)
            OR private.attachment_mentions(coalesce(d.attachments::text, ''), storage.objects.name)
          )
          AND NOT private.viewer_hides_author(d.user_id)
        )
        OR EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE (
            private.attachment_mentions(coalesce(m.attachment_url, ''), storage.objects.name)
            OR private.attachment_mentions(coalesce(m.attachments::text, ''), storage.objects.name)
          )
          AND NOT private.viewer_hides_author(m.user_id)
        )
      )
    )
    OR (
      NOT private.viewer_hides_author(
        NULLIF(
          CASE
            WHEN (storage.foldername(name))[1] IN ('c', 'd')
              THEN (storage.foldername(name))[3]
            ELSE (storage.foldername(name))[1]
          END,
          ''
        )::uuid
      )
      AND (
        EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE (
            private.attachment_mentions(coalesce(m.attachment_url, ''), storage.objects.name)
            OR private.attachment_mentions(coalesce(m.attachments::text, ''), storage.objects.name)
          )
          AND NOT private.viewer_hides_author(m.user_id)
        )
        OR EXISTS (
          SELECT 1
          FROM public.dm_messages d
          WHERE (
            private.attachment_mentions(coalesce(d.attachment_url, ''), storage.objects.name)
            OR private.attachment_mentions(coalesce(d.attachments::text, ''), storage.objects.name)
          )
          AND NOT private.viewer_hides_author(d.user_id)
        )
      )
    )
  )
);

CREATE OR REPLACE FUNCTION private.preview_guest_can_view_channel(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server_id uuid;
BEGIN
  SELECT c.server_id
  INTO v_server_id
  FROM public.channels c
  INNER JOIN public.servers s ON s.id = c.server_id AND s.is_public = true
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN NOT private.channel_hidden_from_everyone(p_channel_id);
END;
$$;

UPDATE storage.buckets
SET public = false
WHERE id IN ('server-emojis', 'server-icons');

DROP POLICY IF EXISTS "Public can read server emojis" ON storage.objects;
DROP POLICY IF EXISTS "server_emojis_read_visible" ON storage.objects;
CREATE POLICY "server_emojis_read_visible"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'server-emojis'
  AND EXISTS (
    SELECT 1
    FROM public.servers s
    WHERE s.id::text = (storage.foldername(name))[1]
      AND (
        s.is_public = true
        OR EXISTS (
          SELECT 1
          FROM public.server_members sm
          WHERE sm.server_id = s.id
            AND sm.user_id = (SELECT auth.uid())
        )
      )
  )
);

DROP POLICY IF EXISTS "server_icons_public_read" ON storage.objects;
DROP POLICY IF EXISTS "server_icons_read_visible" ON storage.objects;
CREATE POLICY "server_icons_read_visible"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'server-icons'
  AND EXISTS (
    SELECT 1
    FROM public.servers s
    WHERE s.id::text = (storage.foldername(name))[1]
      AND (
        s.is_public = true
        OR EXISTS (
          SELECT 1
          FROM public.server_members sm
          WHERE sm.server_id = s.id
            AND sm.user_id = (SELECT auth.uid())
        )
      )
  )
);
