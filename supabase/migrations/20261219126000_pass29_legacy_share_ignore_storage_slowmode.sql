-- Pass 29: stop legacy attachment re-share, apply ignore side effects on direct
-- inserts, honor timeouts on server asset writes, hide public sticker files from
-- non-members, and judge slowmode with channel permissions.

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
    RETURN false;
  END IF;

  IF parts[1] = 'd'
     AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF NOT COALESCE(p_is_forward, false)
       AND (p_conversation_id IS NULL OR p_conversation_id IS DISTINCT FROM scope_id) THEN
      RETURN false;
    END IF;
    IF NOT public.is_dm_participant(scope_id) THEN
      RETURN false;
    END IF;
    IF private.users_are_blocked(p_user_id, NULLIF(uploader, '')::uuid)
       OR EXISTS (
         SELECT 1 FROM public.ignored_users iu
         WHERE iu.ignorer_id = p_user_id
           AND iu.ignored_id = NULLIF(uploader, '')::uuid
       ) THEN
      RETURN false;
    END IF;
    IF uploader = p_user_id::text THEN
      RETURN true;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_messages d
      WHERE d.conversation_id = scope_id
        AND (
          private.attachment_mentions(coalesce(d.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
        )
        AND NOT private.viewer_hides_author(d.user_id)
    );
  END IF;

  -- Legacy {uploaderId}/{file}: the uploader may attach their own file.
  -- Anyone else may only attach it as a verified forward of a message they can read.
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
    );
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_ignore_side_effects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  DELETE FROM public.blocked_users
  WHERE blocker_id = NEW.ignorer_id
    AND blocked_id = NEW.ignored_id;

  DELETE FROM public.friends
  WHERE status = 'pending'
    AND (
      (user_id = NEW.ignorer_id AND friend_id = NEW.ignored_id)
      OR (user_id = NEW.ignored_id AND friend_id = NEW.ignorer_id)
    );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_ignore_side_effects ON public.ignored_users;
CREATE TRIGGER trg_enforce_ignore_side_effects
  AFTER INSERT ON public.ignored_users
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_ignore_side_effects();

DROP POLICY IF EXISTS server_emojis_read_visible ON storage.objects;
CREATE POLICY server_emojis_read_visible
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
          EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.server_id = s.id
              AND sm.user_id = (SELECT auth.uid())
          )
          OR (
            s.is_public = true
            AND (storage.foldername(objects.name))[2] IS DISTINCT FROM 'stickers'
          )
        )
    )
  );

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
  );

DROP POLICY IF EXISTS server_emojis_manage_delete ON storage.objects;
CREATE POLICY server_emojis_manage_delete
  ON storage.objects
  FOR DELETE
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
  );

DROP POLICY IF EXISTS server_icons_manage_upload ON storage.objects;
CREATE POLICY server_icons_manage_upload
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'server-icons'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_SERVER')
    )
  );

DROP POLICY IF EXISTS server_icons_manage_update ON storage.objects;
CREATE POLICY server_icons_manage_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'server-icons'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_SERVER')
    )
  )
  WITH CHECK (
    bucket_id = 'server-icons'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_SERVER')
    )
  );

DROP POLICY IF EXISTS server_icons_manage_delete ON storage.objects;
CREATE POLICY server_icons_manage_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'server-icons'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_SERVER')
    )
  );

CREATE OR REPLACE FUNCTION private.enforce_channel_slowmode()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_seconds integer;
  v_server_id uuid;
  v_owner uuid;
  v_last timestamptz;
BEGIN
  IF NEW.user_id IS NULL OR NEW.channel_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.slowmode_seconds, c.server_id, s.owner_id
    INTO v_seconds, v_server_id, v_owner
  FROM public.channels c
  INNER JOIN public.servers s ON s.id = c.server_id
  WHERE c.id = NEW.channel_id;

  IF v_seconds IS NULL OR v_seconds <= 0 THEN
    RETURN NEW;
  END IF;

  IF v_owner = NEW.user_id THEN
    RETURN NEW;
  END IF;

  IF private.has_server_permission(v_server_id, 'ADMINISTRATOR')
     OR private.has_channel_permission(NEW.channel_id, 'MANAGE_CHANNELS')
     OR private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES') THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(NEW.channel_id::text),
    hashtext(NEW.user_id::text)
  );

  SELECT c.last_sent_at INTO v_last
  FROM private.channel_slowmode_clock c
  WHERE c.channel_id = NEW.channel_id
    AND c.user_id = NEW.user_id;

  IF v_last IS NOT NULL AND v_last > (now() - make_interval(secs => v_seconds)) THEN
    RAISE EXCEPTION 'Slowmode is active — wait before sending again.'
      USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO private.channel_slowmode_clock (channel_id, user_id, last_sent_at)
  VALUES (NEW.channel_id, NEW.user_id, now())
  ON CONFLICT (channel_id, user_id) DO UPDATE
    SET last_sent_at = EXCLUDED.last_sent_at;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "Users can remove own reactions" ON public.message_reactions;
CREATE POLICY "Users can remove own reactions"
  ON public.message_reactions
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = message_reactions.message_id
        AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
    )
  );

DROP POLICY IF EXISTS poll_votes_delete ON public.poll_votes;
CREATE POLICY poll_votes_delete
  ON public.poll_votes
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = poll_votes.message_id
        AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
    )
  );
