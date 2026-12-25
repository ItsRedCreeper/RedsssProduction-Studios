-- 1:1 history, attachments, and unhide must honor either-side ignore.
-- Closed DMs still keep history; hidden is not treated as a deny.
-- Profile INSERT must not forge Pioneer/Funder tags.

CREATE OR REPLACE FUNCTION private.dm_1to1_peer_blocked_or_ignored(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL OR p_conversation_id IS NULL THEN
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
      AND other.user_id IS DISTINCT FROM me
      AND (
        private.users_are_blocked(me, other.user_id)
        OR private.users_are_ignored(me, other.user_id)
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION private.dm_1to1_peer_blocked_or_ignored(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.dm_1to1_peer_blocked_or_ignored(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "Participants can view dm messages" ON public.dm_messages;
CREATE POLICY "Participants can view dm messages"
ON public.dm_messages
FOR SELECT
TO authenticated
USING (
  is_dm_participant(conversation_id)
  AND (
    user_id = (SELECT auth.uid())
    OR NOT EXISTS (
      SELECT 1
      FROM public.ignored_users iu
      WHERE iu.ignorer_id = (SELECT auth.uid())
        AND iu.ignored_id = dm_messages.user_id
    )
  )
  AND CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    ) THEN (
      user_id = (SELECT auth.uid())
      OR NOT private.users_are_blocked((SELECT auth.uid()), user_id)
    )
    ELSE NOT private.dm_1to1_peer_blocked_or_ignored(conversation_id)
  END
);

DROP POLICY IF EXISTS "Authors can delete own dm messages" ON public.dm_messages;
CREATE POLICY "Authors can delete own dm messages"
ON public.dm_messages
FOR DELETE
TO authenticated
USING (
  (SELECT auth.uid()) = user_id
  AND is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1
      FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT private.dm_1to1_peer_blocked_or_ignored(conversation_id)
  )
);

CREATE OR REPLACE FUNCTION public.enforce_dm_participant_immutable_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Cannot move a DM participant row';
  END IF;

  IF COALESCE(OLD.hidden, false) = true
     AND COALESCE(NEW.hidden, false) = false
     AND private.dm_1to1_peer_blocked_or_ignored(NEW.conversation_id) THEN
    RAISE EXCEPTION 'Cannot reopen a blocked or ignored conversation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_profile_insert_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF current_setting('app.profile_tags_bypass', true) IS DISTINCT FROM '1' THEN
    NEW.profile_tags := '{}'::text[];
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_profile_insert_defaults ON public.profiles;
CREATE TRIGGER trg_enforce_profile_insert_defaults
BEFORE INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION private.enforce_profile_insert_defaults();

DROP POLICY IF EXISTS message_attachments_read_scoped ON storage.objects;
CREATE POLICY message_attachments_read_scoped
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
        OR NOT private.dm_1to1_peer_blocked_or_ignored(((storage.foldername(objects.name))[2])::uuid)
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
          AND (
            EXISTS (
              SELECT 1
              FROM public.dm_conversations convo
              WHERE convo.id = dm.conversation_id
                AND COALESCE(convo.is_group, false) = true
            )
            OR NOT private.dm_1to1_peer_blocked_or_ignored(dm.conversation_id)
          )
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
          OR NOT private.dm_1to1_peer_blocked_or_ignored(dm.conversation_id)
        )
    )
  )
);
