-- Pass 36: moderators who can still read a blocked or ignored author's
-- channel message can also sign and reuse that message's legacy attachments.

DROP POLICY IF EXISTS message_attachments_read_legacy ON storage.objects;
CREATE POLICY message_attachments_read_legacy
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (storage.foldername(objects.name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND coalesce(array_length(storage.foldername(objects.name), 1), 0) = 1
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
        AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
    )
    OR (
      NOT private.viewer_hides_author(((storage.foldername(objects.name))[1])::uuid)
      AND EXISTS (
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
                AND coalesce(convo.is_group, false) = true
            )
            OR NOT private.dm_1to1_peer_blocked_or_ignored(dm.conversation_id)
          )
      )
    )
  )
);

CREATE OR REPLACE FUNCTION public.can_preview_message_attachment(p_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_parts text[];
  v_author uuid;
BEGIN
  IF auth.uid() IS NULL OR p_path IS NULL OR position('..' IN p_path) > 0 OR left(p_path, 1) = '/' THEN
    RETURN false;
  END IF;

  v_parts := string_to_array(p_path, '/');
  IF v_parts IS NULL THEN
    RETURN false;
  END IF;

  IF coalesce(array_length(v_parts, 1), 0) = 4
     AND v_parts[1] IN ('c', 'd')
     AND v_parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND v_parts[3] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND length(v_parts[4]) > 0 THEN
    v_author := v_parts[3]::uuid;
  ELSIF coalesce(array_length(v_parts, 1), 0) = 2
     AND v_parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND length(v_parts[2]) > 0 THEN
    v_author := v_parts[1]::uuid;
  ELSE
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.messages m
    JOIN public.channels c ON c.id = m.channel_id
    WHERE m.thread_id IS NULL
      AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
      AND (
        private.attachment_mentions(coalesce(m.attachment_url, ''), p_path)
        OR private.attachment_mentions(coalesce(m.attachments::text, ''), p_path)
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.server_bans b
        WHERE b.server_id = c.server_id
          AND b.user_id = auth.uid()
          AND (b.expires_at IS NULL OR b.expires_at > now())
      )
      AND (
        CASE
          WHEN private.is_server_member(c.server_id) THEN
            private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
            AND (
              private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
              OR m.created_at >= now() - interval '1 minute'
            )
          ELSE
            private.preview_guest_can_view_channel(m.channel_id)
            AND (
              NOT private.channel_history_hidden_from_everyone(m.channel_id)
              OR m.created_at >= now() - interval '1 minute'
            )
        END
      )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION private.attachment_path_allowed(p_url text, p_user_id uuid, p_channel_id uuid, p_conversation_id uuid, p_is_forward boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  path text;
  parts text[];
  uploader text;
  scope_id uuid;
  v_group boolean;
BEGIN
  IF p_url IS NULL OR length(p_url) = 0 THEN
    RETURN true;
  END IF;
  path := private.attachment_storage_path(p_url);
  IF path IS NULL THEN
    RETURN false;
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

  IF parts[1] = 'c'
     AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF NOT COALESCE(p_is_forward, false)
       AND (p_channel_id IS NULL OR p_channel_id IS DISTINCT FROM scope_id) THEN
      RETURN false;
    END IF;
    IF uploader = p_user_id::text
       AND private.has_channel_permission_for(p_user_id, scope_id, 'VIEW_CHANNEL')
       AND (
         COALESCE(p_is_forward, false)
         OR p_channel_id IS NOT DISTINCT FROM scope_id
       ) THEN
      RETURN true;
    END IF;
    IF private.has_channel_permission_for(p_user_id, scope_id, 'VIEW_CHANNEL')
       AND EXISTS (
         SELECT 1
         FROM public.messages m
         WHERE m.channel_id = scope_id
           AND (
             private.attachment_mentions(coalesce(m.attachment_url, ''), path)
             OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
           )
           AND (
             private.has_channel_permission_for(p_user_id, scope_id, 'READ_MESSAGE_HISTORY')
             OR m.created_at >= timezone('utc', now()) - interval '1 minute'
           )
           AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
       ) THEN
      RETURN true;
    END IF;
    IF COALESCE(p_is_forward, false) AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE (
          private.attachment_mentions(coalesce(m.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
        )
        AND private.has_channel_permission_for(p_user_id, m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission_for(p_user_id, m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= timezone('utc', now()) - interval '1 minute'
        )
        AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
    ) THEN
      RETURN true;
    END IF;
    IF COALESCE(p_is_forward, false) AND EXISTS (
      SELECT 1
      FROM public.dm_messages d
      WHERE (
          private.attachment_mentions(coalesce(d.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
        )
        AND public.is_dm_participant(d.conversation_id)
        AND NOT private.viewer_hides_author(d.user_id)
        AND NOT private.dm_1to1_peer_blocked_or_ignored_for(d.conversation_id, p_user_id)
    ) THEN
      RETURN true;
    END IF;
    RETURN false;
  END IF;

  IF parts[1] = 'd'
     AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF NOT COALESCE(p_is_forward, false)
       AND (p_conversation_id IS NULL OR p_conversation_id IS DISTINCT FROM scope_id) THEN
      RETURN false;
    END IF;
    IF public.is_dm_participant(scope_id) THEN
      SELECT COALESCE(c.is_group, false) INTO v_group
      FROM public.dm_conversations c
      WHERE c.id = scope_id;
      IF private.users_are_blocked(p_user_id, NULLIF(uploader, '')::uuid)
         OR private.dm_1to1_peer_blocked_or_ignored_for(scope_id, p_user_id)
         OR (
           COALESCE(v_group, false)
           AND EXISTS (
             SELECT 1 FROM public.ignored_users iu
             WHERE iu.ignorer_id = p_user_id
               AND iu.ignored_id = NULLIF(uploader, '')::uuid
           )
         )
         OR (
           NOT COALESCE(v_group, false)
           AND private.users_are_ignored(p_user_id, NULLIF(uploader, '')::uuid)
         ) THEN
        RETURN false;
      END IF;
      IF uploader = p_user_id::text THEN
        RETURN true;
      END IF;
      IF EXISTS (
        SELECT 1
        FROM public.dm_messages d
        WHERE d.conversation_id = scope_id
          AND (
            private.attachment_mentions(coalesce(d.attachment_url, ''), path)
            OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
          )
          AND NOT private.viewer_hides_author(d.user_id)
      ) THEN
        RETURN true;
      END IF;
    END IF;
    IF COALESCE(p_is_forward, false) AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE (
          private.attachment_mentions(coalesce(m.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
        )
        AND private.has_channel_permission_for(p_user_id, m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission_for(p_user_id, m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= timezone('utc', now()) - interval '1 minute'
        )
        AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
    ) THEN
      RETURN true;
    END IF;
    IF COALESCE(p_is_forward, false) AND EXISTS (
      SELECT 1
      FROM public.dm_messages d
      WHERE (
          private.attachment_mentions(coalesce(d.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
        )
        AND public.is_dm_participant(d.conversation_id)
        AND NOT private.viewer_hides_author(d.user_id)
        AND NOT private.dm_1to1_peer_blocked_or_ignored_for(d.conversation_id, p_user_id)
    ) THEN
      RETURN true;
    END IF;
    RETURN false;
  END IF;

  IF parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND array_length(parts, 1) = 2 THEN
    IF uploader = p_user_id::text THEN
      RETURN true;
    END IF;
    IF NOT COALESCE(p_is_forward, false) THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE (
          private.attachment_mentions(coalesce(m.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
        )
        AND private.has_channel_permission_for(p_user_id, m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission_for(p_user_id, m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= timezone('utc', now()) - interval '1 minute'
        )
        AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
    ) OR EXISTS (
      SELECT 1
      FROM public.dm_messages d
      WHERE (
          private.attachment_mentions(coalesce(d.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
        )
        AND public.is_dm_participant(d.conversation_id)
        AND NOT private.viewer_hides_author(d.user_id)
        AND NOT private.dm_1to1_peer_blocked_or_ignored_for(d.conversation_id, p_user_id)
    );
  END IF;

  RETURN false;
END;
$function$;

ALTER TABLE public.messages DISABLE TRIGGER USER;
UPDATE public.messages
SET
  attachment_url = NULL,
  attachments = '[]'::jsonb
WHERE id IN (
  'eb2707c0-89c4-4ae8-8b46-1fcb5abe9b3d',
  'fee8206c-86d8-480a-9744-9f6eb0f5dd80'
);
ALTER TABLE public.messages ENABLE TRIGGER USER;
