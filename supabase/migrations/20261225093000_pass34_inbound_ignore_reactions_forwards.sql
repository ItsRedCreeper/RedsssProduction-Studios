-- 1:1 DM reactions and forwards must honor either-side ignore, matching
-- history and attachment reads. Group DMs keep per-author hide rules.

DROP POLICY IF EXISTS "DM participants can view reactions" ON public.dm_message_reactions;
CREATE POLICY "DM participants can view reactions"
ON public.dm_message_reactions
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.dm_messages m
    JOIN public.dm_participants p ON p.conversation_id = m.conversation_id
    WHERE m.id = dm_message_reactions.message_id
      AND p.user_id = (SELECT auth.uid())
      AND (
        EXISTS (
          SELECT 1
          FROM public.dm_conversations d
          WHERE d.id = m.conversation_id
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT private.dm_1to1_peer_blocked_or_ignored(m.conversation_id)
      )
  )
  AND NOT private.viewer_hides_author(user_id)
);

CREATE OR REPLACE FUNCTION public.enforce_forwarded_from()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
  -- Ignore client-supplied body/files — stamp from the verified source.
  NEW.content := COALESCE(v_content, '');
  NEW.attachments := COALESCE(v_attachments, '[]'::jsonb);
  NEW.attachment_url := v_attachment_url;
  NEW.attachment_type := v_attachment_type;
  RETURN NEW;
END;
$$;
