-- 1:1 attachment reuse must honor either-side ignore, matching history and
-- storage reads. Sticker objects stay capped at 512 KB.

CREATE OR REPLACE FUNCTION private.dm_1to1_peer_blocked_or_ignored_for(
  p_conversation_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF p_user_id IS NULL OR p_conversation_id IS NULL THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.dm_conversations d
    WHERE d.id = p_conversation_id
      AND COALESCE(d.is_group, false) = true
  ) THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.dm_participants other
    WHERE other.conversation_id = p_conversation_id
      AND other.user_id IS DISTINCT FROM p_user_id
      AND (
        private.users_are_blocked(p_user_id, other.user_id)
        OR private.users_are_ignored(p_user_id, other.user_id)
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION private.dm_1to1_peer_blocked_or_ignored_for(uuid, uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.attachment_path_allowed(
  p_url text,
  p_user_id uuid,
  p_channel_id uuid,
  p_conversation_id uuid,
  p_is_forward boolean DEFAULT false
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
       AND NOT private.viewer_hides_author(NULLIF(uploader, '')::uuid)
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
           AND NOT private.viewer_hides_author(m.user_id)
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
        AND NOT private.viewer_hides_author(m.user_id)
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
      IF private.users_are_blocked(p_user_id, NULLIF(uploader, '')::uuid)
         OR private.users_are_ignored(p_user_id, NULLIF(uploader, '')::uuid)
         OR private.dm_1to1_peer_blocked_or_ignored_for(scope_id, p_user_id) THEN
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
        AND NOT private.viewer_hides_author(m.user_id)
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
        AND NOT private.viewer_hides_author(m.user_id)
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
$$;

CREATE OR REPLACE FUNCTION private.enforce_server_sticker_url()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_path text;
  v_size bigint;
BEGIN
  IF NOT private.server_asset_url_allowed(NEW.url, NEW.server_id, 'server-emojis')
     OR lower(NEW.url) ~ '\.gif$'
     OR NEW.url !~ (
       '/storage/v1/object/(public|sign|authenticated)/server-emojis/'
       || NEW.server_id::text
       || '/stickers/[^/?#[:space:]]+\.(png|webp)$'
     )
  THEN
    RAISE EXCEPTION 'Sticker must be an uploaded PNG or WebP';
  END IF;

  v_path := NEW.server_id::text || '/stickers/' || substring(
    NEW.url from '/stickers/([^/?#[:space:]]+)$'
  );
  SELECT COALESCE((o.metadata->>'size')::bigint, 0)
    INTO v_size
  FROM storage.objects o
  WHERE o.bucket_id = 'server-emojis'
    AND o.name = v_path;
  IF v_size IS NULL OR v_size <= 0 OR v_size > 524288 THEN
    RAISE EXCEPTION 'Sticker must be 512 KB or smaller';
  END IF;
  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS server_emojis_manage_upload ON storage.objects;
CREATE POLICY server_emojis_manage_upload
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'server-emojis'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_EMOJIS')
    )
    AND (
      (storage.foldername(name))[2] IS DISTINCT FROM 'stickers'
      OR (
        lower(name) ~ '/stickers/[^/]+\.(png|webp)$'
        AND lower(COALESCE(metadata->>'mimetype', '')) IN ('image/png', 'image/webp')
        AND COALESCE((metadata->>'size')::bigint, 0) BETWEEN 1 AND 524288
      )
    )
  );

DROP POLICY IF EXISTS server_emojis_manage_update ON storage.objects;
CREATE POLICY server_emojis_manage_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'server-emojis'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_EMOJIS')
    )
  )
  WITH CHECK (
    bucket_id = 'server-emojis'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_EMOJIS')
    )
    AND (
      (storage.foldername(name))[2] IS DISTINCT FROM 'stickers'
      OR (
        lower(name) ~ '/stickers/[^/]+\.(png|webp)$'
        AND lower(COALESCE(metadata->>'mimetype', '')) IN ('image/png', 'image/webp')
        AND COALESCE((metadata->>'size')::bigint, 0) BETWEEN 1 AND 524288
      )
    )
  );
