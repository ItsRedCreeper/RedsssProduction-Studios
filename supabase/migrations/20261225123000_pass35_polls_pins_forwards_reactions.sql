-- Pass 35: poll flags and option uniqueness, forwarded poll payloads, and
-- channel reaction writes must honor the same history window as reads.

CREATE OR REPLACE FUNCTION public.enforce_message_poll_shape()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_opts jsonb;
  v_elem jsonb;
  v_len int;
  v_seen text[] := '{}';
  v_key text;
  v_question text;
  v_norm text;
BEGIN
  IF NEW.message_kind IS DISTINCT FROM 'poll' THEN
    RETURN NEW;
  END IF;

  IF NEW.poll IS NULL OR jsonb_typeof(NEW.poll) <> 'object' THEN
    RAISE EXCEPTION 'Poll payload must be a JSON object';
  END IF;

  IF NEW.poll ? 'closed' THEN
    RAISE EXCEPTION 'Poll closed flag is not allowed';
  END IF;

  FOR v_key IN SELECT jsonb_object_keys(NEW.poll)
  LOOP
    IF v_key NOT IN ('question', 'options', 'allowMultiple', 'allow_multiple') THEN
      RAISE EXCEPTION 'Unknown poll field';
    END IF;
  END LOOP;

  IF jsonb_typeof(NEW.poll -> 'question') <> 'string' THEN
    RAISE EXCEPTION 'Poll question must be a string';
  END IF;

  v_question := btrim(NEW.poll ->> 'question');
  IF v_question IS NULL OR char_length(v_question) < 1 THEN
    RAISE EXCEPTION 'Poll question is required';
  END IF;
  IF char_length(NEW.poll ->> 'question') > 300 THEN
    RAISE EXCEPTION 'Poll question is too long';
  END IF;

  v_opts := NEW.poll -> 'options';
  IF v_opts IS NULL OR jsonb_typeof(v_opts) <> 'array' THEN
    RAISE EXCEPTION 'Poll options must be an array of strings';
  END IF;

  v_len := jsonb_array_length(v_opts);
  IF v_len < 2 OR v_len > 10 THEN
    RAISE EXCEPTION 'Poll must have between 2 and 10 options';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_opts)
  LOOP
    IF jsonb_typeof(v_elem) <> 'string' THEN
      RAISE EXCEPTION 'Each poll option must be a string';
    END IF;
    IF char_length(btrim(v_elem #>> '{}')) < 1 THEN
      RAISE EXCEPTION 'Poll options cannot be empty';
    END IF;
    IF char_length(v_elem #>> '{}') > 100 THEN
      RAISE EXCEPTION 'Poll option is too long';
    END IF;
    v_norm := btrim(private.automod_normalize(v_elem #>> '{}'));
    IF v_norm IS NULL OR char_length(v_norm) < 1 THEN
      RAISE EXCEPTION 'Poll options cannot be empty';
    END IF;
    IF v_norm = ANY (v_seen) THEN
      RAISE EXCEPTION 'Poll options must be unique';
    END IF;
    v_seen := array_append(v_seen, v_norm);
  END LOOP;

  IF (NEW.poll ? 'allowMultiple')
     AND jsonb_typeof(NEW.poll -> 'allowMultiple') <> 'boolean' THEN
    RAISE EXCEPTION 'Poll allowMultiple must be a boolean';
  END IF;

  IF (NEW.poll ? 'allow_multiple')
     AND jsonb_typeof(NEW.poll -> 'allow_multiple') <> 'boolean' THEN
    RAISE EXCEPTION 'Poll allow_multiple must be a boolean';
  END IF;

  RETURN NEW;
END;
$function$;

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
  END IF;
  RETURN NEW;
END;
$function$;

DROP POLICY IF EXISTS "Members can add reactions" ON public.message_reactions;
CREATE POLICY "Members can add reactions" ON public.message_reactions
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = message_reactions.message_id
        AND private.has_channel_permission(m.channel_id, 'ADD_REACTIONS')
        AND (
          private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= now() - interval '1 minute'
        )
        AND NOT private.viewer_hides_author(m.user_id)
        AND NOT private.message_thread_write_locked(m.id)
    )
  );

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
        AND (
          private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= now() - interval '1 minute'
        )
        AND NOT private.message_thread_write_locked(m.id)
    )
  );
