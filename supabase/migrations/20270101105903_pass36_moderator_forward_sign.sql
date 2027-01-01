-- Pass 36: moderators who can read a blocked or ignored author's channel
-- message can also forward it and sign that author's forwarded attachments.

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
  src_server uuid;
  v_name text;
  v_group boolean;
  v_content text;
  v_attachments jsonb;
  v_attachment_url text;
  v_attachment_type text;
  v_kind text;
  v_poll jsonb;
  v_options text;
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

  SELECT m.user_id, m.channel_id, m.content, m.attachments, m.attachment_url, m.attachment_type, m.message_kind, m.poll
    INTO src_author, src_channel, v_content, v_attachments, v_attachment_url, v_attachment_type, v_kind, v_poll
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
        AND (
          m.user_id IS NOT DISTINCT FROM NEW.user_id
          OR private.has_channel_permission_for(NEW.user_id, m.channel_id, 'MANAGE_MESSAGES')
          OR NOT (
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
    SELECT c.server_id INTO src_server
    FROM public.channels c
    WHERE c.id = src_channel;
    IF src_server IS NOT NULL
       AND private.member_is_timed_out(src_server, NEW.user_id) THEN
      RAISE EXCEPTION 'You are timed out in this server';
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
        AND (
          private.users_are_blocked(NEW.user_id, other.user_id)
          OR private.users_are_ignored(NEW.user_id, other.user_id)
        )
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
  END IF;

  SELECT username INTO v_name FROM public.profiles WHERE id = src_author;
  NEW.forwarded_from := jsonb_build_object(
    'from', COALESCE(v_name, 'unknown'),
    'messageId', src_id,
    'userId', src_author
  );
  NEW.content := COALESCE(v_content, '');
  NEW.attachments := COALESCE(v_attachments, '[]'::jsonb);
  NEW.attachment_url := v_attachment_url;
  NEW.attachment_type := v_attachment_type;
  IF TG_TABLE_NAME = 'messages' THEN
    IF v_kind = 'poll' THEN
      NEW.message_kind := 'poll';
      NEW.poll := v_poll;
    ELSE
      NEW.poll := NULL;
      IF NEW.message_kind IS NOT DISTINCT FROM 'poll' THEN
        NEW.message_kind := 'default';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'dm_messages' AND v_kind = 'poll' THEN
    NEW.content := btrim(COALESCE(v_poll ->> 'question', v_content, ''));
    IF jsonb_typeof(v_poll -> 'options') = 'array' THEN
      SELECT string_agg(ord::text || '. ' || opt, E'\n' ORDER BY ord)
        INTO v_options
      FROM jsonb_array_elements_text(v_poll -> 'options') WITH ORDINALITY AS t(opt, ord);
      IF v_options IS NOT NULL AND length(v_options) > 0 THEN
        NEW.content := NEW.content || E'\n' || v_options;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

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
          AND (
            NOT private.viewer_hides_author(((storage.foldername(objects.name))[3])::uuid)
            OR private.has_channel_permission(m.channel_id, 'MANAGE_MESSAGES')
          )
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
