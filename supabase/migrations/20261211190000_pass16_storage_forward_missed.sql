-- Pass 16: fix server asset storage path binding, harden forwards, gate missed-call inserts.

-- 1) storage.foldername(s.name) was bound to servers.name (display name), so
--    SELECT/manage owner branches never matched object paths under {serverId}/...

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
    WHERE s.id::text = (storage.foldername(objects.name))[1]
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
    WHERE s.id::text = (storage.foldername(objects.name))[1]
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

DROP POLICY IF EXISTS "server_emojis_manage_upload" ON storage.objects;
CREATE POLICY "server_emojis_manage_upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

DROP POLICY IF EXISTS "server_emojis_manage_update" ON storage.objects;
CREATE POLICY "server_emojis_manage_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
)
WITH CHECK (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

DROP POLICY IF EXISTS "server_emojis_manage_delete" ON storage.objects;
CREATE POLICY "server_emojis_manage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

DROP POLICY IF EXISTS "server_icons_manage_upload" ON storage.objects;
CREATE POLICY "server_icons_manage_upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);

DROP POLICY IF EXISTS "server_icons_manage_update" ON storage.objects;
CREATE POLICY "server_icons_manage_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
)
WITH CHECK (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);

DROP POLICY IF EXISTS "server_icons_manage_delete" ON storage.objects;
CREATE POLICY "server_icons_manage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);

-- 2) Forwarded channel messages must copy body/attachments from the source.
CREATE OR REPLACE FUNCTION public.enforce_forwarded_from()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  src_id uuid;
  src_author uuid;
  src_channel uuid;
  src_convo uuid;
  v_name text;
  v_group boolean;
  v_content text;
  v_attachments jsonb;
  v_attachment_url text;
  v_attachment_type text;
BEGIN
  IF NEW.forwarded_from IS NULL THEN
    RETURN NEW;
  END IF;
  BEGIN
    src_id := NULLIF(NEW.forwarded_from ->> 'messageId', '')::uuid;
  EXCEPTION WHEN others THEN
    NEW.forwarded_from := NULL;
    RETURN NEW;
  END;
  IF src_id IS NULL THEN
    NEW.forwarded_from := NULL;
    RETURN NEW;
  END IF;

  SELECT m.user_id, m.channel_id, m.content, m.attachments, m.attachment_url, m.attachment_type
    INTO src_author, src_channel, v_content, v_attachments, v_attachment_url, v_attachment_type
  FROM public.messages m WHERE m.id = src_id;

  IF src_author IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = src_id
        AND private.has_channel_permission_for(NEW.user_id, m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission_for(NEW.user_id, m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= now() - interval '1 minute'
        )
        AND NOT (
          m.user_id IS DISTINCT FROM NEW.user_id
          AND (
            private.users_are_blocked(NEW.user_id, m.user_id)
            OR EXISTS (
              SELECT 1 FROM public.ignored_users iu
              WHERE iu.ignorer_id = NEW.user_id AND iu.ignored_id = m.user_id
            )
          )
        )
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
  ELSE
    SELECT d.user_id, d.conversation_id, d.content, d.attachments, d.attachment_url, d.attachment_type
      INTO src_author, src_convo, v_content, v_attachments, v_attachment_url, v_attachment_type
    FROM public.dm_messages d WHERE d.id = src_id;
    IF src_author IS NULL THEN
      RAISE EXCEPTION 'Forward source not found';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = src_convo AND p.user_id = NEW.user_id
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
    IF src_author IS DISTINCT FROM NEW.user_id AND EXISTS (
      SELECT 1 FROM public.ignored_users iu
      WHERE iu.ignorer_id = NEW.user_id AND iu.ignored_id = src_author
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
    SELECT COALESCE(d.is_group, false) INTO v_group
    FROM public.dm_conversations d
    WHERE d.id = src_convo;
    IF COALESCE(v_group, false) THEN
      IF src_author IS DISTINCT FROM NEW.user_id
         AND private.users_are_blocked(NEW.user_id, src_author) THEN
        RAISE EXCEPTION 'Cannot forward a message you cannot view';
      END IF;
    ELSIF EXISTS (
      SELECT 1
      FROM public.dm_participants other
      WHERE other.conversation_id = src_convo
        AND other.user_id <> NEW.user_id
        AND private.users_are_blocked(NEW.user_id, other.user_id)
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
  END IF;

  SELECT username INTO v_name FROM public.profiles WHERE id = src_author;
  NEW.forwarded_from := jsonb_build_object(
    'from', COALESCE(v_name, 'unknown'),
    'messageId', src_id
  );
  -- Ignore client-supplied body/files — stamp from the verified source.
  NEW.content := COALESCE(v_content, '');
  NEW.attachments := COALESCE(v_attachments, '[]'::jsonb);
  NEW.attachment_url := v_attachment_url;
  NEW.attachment_type := v_attachment_type;
  RETURN NEW;
END;
$function$;

-- 3) Missed-call system lines require a real recent ring by the caller.
CREATE OR REPLACE FUNCTION public.insert_missed_call_dm(p_conversation_id uuid, p_content text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_group boolean;
  v_kind text;
  v_duration text;
  v_duration_int integer;
  v_caller text;
  v_peer text;
  v_peer_id uuid;
  v_content text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_content IS NULL
     OR (
       p_content NOT LIKE '[[missed_call]]|%'
       AND p_content NOT LIKE '__missed_call__|%'
     ) THEN
    RAISE EXCEPTION 'invalid missed call payload';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dm_participants dp
    WHERE dp.conversation_id = p_conversation_id
      AND dp.user_id = v_uid
      AND COALESCE(dp.hidden, false) = false
  ) THEN
    RAISE EXCEPTION 'not a participant';
  END IF;

  -- Must have started a 1:1 ring for this conversation recently (or still open).
  IF NOT EXISTS (
    SELECT 1
    FROM public.dm_call_sessions s
    WHERE s.conversation_id = p_conversation_id
      AND s.started_by = v_uid
      AND COALESCE(s.updated_at, s.created_at) > timezone('utc', now()) - interval '2 minutes'
  ) THEN
    RAISE EXCEPTION 'no recent call session';
  END IF;

  SELECT COALESCE(d.is_group, false) INTO v_group
  FROM public.dm_conversations d
  WHERE d.id = p_conversation_id;

  IF COALESCE(v_group, false) THEN
    RAISE EXCEPTION 'missed call is 1:1 only';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.dm_participants other
    WHERE other.conversation_id = p_conversation_id
      AND other.user_id <> v_uid
      AND (
        private.users_are_blocked(v_uid, other.user_id)
        OR private.users_are_ignored(v_uid, other.user_id)
      )
  ) THEN
    RAISE EXCEPTION 'blocked';
  END IF;

  v_kind := split_part(p_content, '|', 2);
  IF v_kind IS DISTINCT FROM 'video' THEN
    v_kind := 'voice';
  END IF;
  v_duration := split_part(p_content, '|', 5);
  IF v_duration !~ '^[0-9]+$' THEN
    v_duration := '30';
  END IF;
  v_duration_int := LEAST(GREATEST(v_duration::integer, 1), 300);
  v_duration := v_duration_int::text;

  SELECT COALESCE(username, 'Someone') INTO v_caller
  FROM public.profiles WHERE id = v_uid;

  SELECT other.user_id INTO v_peer_id
  FROM public.dm_participants other
  WHERE other.conversation_id = p_conversation_id
    AND other.user_id <> v_uid
  ORDER BY other.user_id
  LIMIT 1;

  SELECT COALESCE(username, 'Someone') INTO v_peer
  FROM public.profiles WHERE id = v_peer_id;

  v_content := '[[missed_call]]|' || v_kind || '|'
    || replace(COALESCE(v_caller, 'Someone'), '|', '') || '|'
    || replace(COALESCE(v_peer, 'Someone'), '|', '') || '|'
    || v_duration;

  PERFORM set_config('app.system_message', '1', true);
  INSERT INTO public.dm_messages (
    conversation_id, user_id, content, is_system, pinned
  ) VALUES (
    p_conversation_id, v_uid, v_content, true, false
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
