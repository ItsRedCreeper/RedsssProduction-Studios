-- Pass 36: moderator-visible reactions and poll votes, poll payload hygiene,
-- DM poll forwards, and a database pin cap.

CREATE OR REPLACE FUNCTION public.get_channel_messages(p_channel_id uuid, p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_limit integer;
  v_history boolean;
  v_manage boolean;
  v_messages jsonb;
  v_ids uuid[];
  v_reactions jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN jsonb_build_object('messages', '[]'::jsonb, 'reactions', '[]'::jsonb);
  END IF;

  IF NOT private.is_server_member(v_server_id) THEN
    RAISE EXCEPTION 'Not a server member';
  END IF;

  IF NOT private.has_channel_permission_for(v_uid, p_channel_id, 'VIEW_CHANNEL') THEN
    RAISE EXCEPTION 'Missing View Channel permission';
  END IF;

  v_history := private.has_channel_permission_for(
    v_uid,
    p_channel_id,
    'READ_MESSAGE_HISTORY'
  );
  v_manage := private.has_channel_permission_for(
    v_uid,
    p_channel_id,
    'MANAGE_MESSAGES'
  );

  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at ASC), '[]'::jsonb)
  INTO v_messages
  FROM (
    SELECT
      m.id,
      m.channel_id,
      m.user_id,
      m.content,
      m.created_at,
      m.reply_to_id,
      m.pinned,
      m.edited_at,
      m.attachment_url,
      m.attachment_type,
      m.attachments,
      m.is_system,
      m.thread_id,
      m.message_kind,
      m.poll,
      m.forwarded_from,
      jsonb_build_object(
        'username', COALESCE(p.username, 'Unknown'),
        'avatar_url', p.avatar_url
      ) AS profiles,
      CASE
        WHEN parent.id IS NULL THEN NULL
        WHEN NOT v_history AND parent.created_at < now() - interval '1 minute' THEN NULL
        WHEN private.viewer_hides_author(parent.user_id) AND NOT v_manage THEN
          jsonb_build_object(
            'id', parent.id,
            'content', '',
            'user_id', parent.user_id,
            'profiles', NULL
          )
        ELSE jsonb_build_object(
          'id', parent.id,
          'content', parent.content,
          'user_id', parent.user_id,
          'profiles', jsonb_build_object(
            'username', COALESCE(pp.username, 'Unknown'),
            'avatar_url', pp.avatar_url
          )
        )
      END AS reply_to
    FROM (
      SELECT *
      FROM public.messages m2
      WHERE m2.channel_id = p_channel_id
        AND m2.thread_id IS NULL
        AND (p_before IS NULL OR m2.created_at < p_before)
        AND (
          NOT private.viewer_hides_author(m2.user_id)
          OR v_manage
        )
        AND (
          v_history
          OR m2.created_at >= now() - interval '1 minute'
        )
      ORDER BY m2.created_at DESC
      LIMIT v_limit
    ) m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    LEFT JOIN public.messages parent
      ON parent.id = m.reply_to_id
     AND parent.channel_id = m.channel_id
     AND parent.thread_id IS NOT DISTINCT FROM m.thread_id
    LEFT JOIN public.profiles pp ON pp.id = parent.user_id
  ) r;

  SELECT COALESCE(array_agg((msg->>'id')::uuid), ARRAY[]::uuid[])
  INTO v_ids
  FROM jsonb_array_elements(v_messages) AS msg;

  IF cardinality(v_ids) = 0 THEN
    v_reactions := '[]'::jsonb;
  ELSE
    SELECT COALESCE(jsonb_agg(to_jsonb(rx)), '[]'::jsonb)
    INTO v_reactions
    FROM public.message_reactions rx
    WHERE rx.message_id = ANY (v_ids)
      AND private.viewer_can_read_channel_author(p_channel_id, rx.user_id);
  END IF;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'reactions', v_reactions
  );
END;
$function$;

DROP POLICY IF EXISTS "poll_votes_select" ON public.poll_votes;
CREATE POLICY "poll_votes_select"
ON public.poll_votes
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = poll_votes.message_id
      AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
      AND (
        private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
        OR m.created_at >= now() - interval '1 minute'
      )
      AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
      AND private.viewer_can_read_channel_author(m.channel_id, poll_votes.user_id)
  )
);

DROP POLICY IF EXISTS "poll_votes_insert" ON public.poll_votes;
CREATE POLICY "poll_votes_insert"
ON public.poll_votes
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = user_id
  AND EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = poll_votes.message_id
      AND m.message_kind = 'poll'
      AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
      AND private.has_channel_permission(m.channel_id, 'SEND_MESSAGES')
      AND (
        private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
        OR m.created_at >= (now() - interval '1 minute')
      )
      AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
      AND NOT private.message_thread_write_locked(m.id)
  )
);

CREATE OR REPLACE FUNCTION public.get_public_poll_tallies(p_message_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ids uuid[];
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
  INTO v_ids
  FROM (
    SELECT DISTINCT unnest(coalesce(p_message_ids, ARRAY[]::uuid[])) AS id
    LIMIT 100
  ) s;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'message_id', t.message_id,
    'option_index', t.option_index,
    'votes', t.votes
  )), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT v.message_id, v.option_index, count(*)::integer AS votes
    FROM public.poll_votes v
    JOIN public.messages m ON m.id = v.message_id
    JOIN public.channels c ON c.id = m.channel_id
    WHERE v.message_id = ANY (v_ids)
      AND m.thread_id IS NULL
      AND m.message_kind = 'poll'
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
            AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
            AND private.viewer_can_read_channel_author(m.channel_id, v.user_id)
          ELSE
            private.preview_guest_can_view_channel(m.channel_id)
            AND (
              NOT private.channel_history_hidden_from_everyone(m.channel_id)
              OR m.created_at >= now() - interval '1 minute'
            )
            AND NOT private.viewer_hides_author(m.user_id)
            AND NOT private.viewer_hides_author(v.user_id)
        END
      )
    GROUP BY v.message_id, v.option_index
  ) t;

  RETURN v_rows;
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
        AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
        AND NOT private.message_thread_write_locked(m.id)
    )
  );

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
    NEW.poll := NULL;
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

CREATE OR REPLACE FUNCTION public.enforce_message_no_client_system()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_username text;
BEGIN
  IF NOT COALESCE(NEW.is_system, false) THEN
    IF NEW.content LIKE '[[missed_call]]|%'
       OR NEW.content LIKE '\_\_missed\_call\_\_|%' ESCAPE '\' THEN
      RAISE EXCEPTION 'Cannot forge missed-call messages';
    END IF;
    RETURN NEW;
  END IF;
  IF current_setting('app.system_message', true) = '1' THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(NULLIF(p.username, ''), 'Someone')
    INTO v_username
  FROM public.profiles p
  WHERE p.id = NEW.user_id;
  IF (
       private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES')
       OR private.has_channel_permission(NEW.channel_id, 'ADMINISTRATOR')
       OR EXISTS (
         SELECT 1 FROM public.servers s
         JOIN public.channels c ON c.server_id = s.id
         WHERE c.id = NEW.channel_id AND s.owner_id = NEW.user_id
       )
     )
     AND NEW.content = COALESCE(v_username, 'Someone') || ' pinned a message to this channel.'
     AND NEW.thread_id IS NULL
     AND COALESCE(NEW.message_kind, 'text') IN ('text', 'default')
     AND NEW.attachment_url IS NULL
     AND COALESCE(NEW.attachments, '[]'::jsonb) = '[]'::jsonb
     AND NEW.poll IS NULL
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Cannot forge system messages';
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

CREATE OR REPLACE FUNCTION private.enforce_message_pin_permission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.pinned IS DISTINCT FROM OLD.pinned THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'not authorized to pin';
    END IF;
    IF NEW.pinned THEN
      PERFORM 1 FROM public.channels c WHERE c.id = NEW.channel_id FOR UPDATE;
      IF (
        SELECT count(*)
        FROM public.messages m
        WHERE m.channel_id = NEW.channel_id
          AND m.pinned
          AND m.id IS DISTINCT FROM NEW.id
      ) >= 250 THEN
        RAISE EXCEPTION 'This channel already has 250 pinned messages.';
      END IF;
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.channels c
      JOIN public.servers s ON s.id = c.server_id
      WHERE c.id = NEW.channel_id AND s.owner_id = auth.uid()
    ) THEN
      RETURN NEW;
    END IF;
    IF private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Missing permission to pin messages';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.enforce_dm_pin_cap()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.pinned IS DISTINCT FROM OLD.pinned AND NEW.pinned THEN
    PERFORM 1
    FROM public.dm_conversations c
    WHERE c.id = NEW.conversation_id
    FOR UPDATE;
    IF (
      SELECT count(*)
      FROM public.dm_messages m
      WHERE m.conversation_id = NEW.conversation_id
        AND m.pinned
        AND m.id IS DISTINCT FROM NEW.id
    ) >= 250 THEN
      RAISE EXCEPTION 'This conversation already has 250 pinned messages.';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_dm_pin_cap ON public.dm_messages;
CREATE TRIGGER trg_enforce_dm_pin_cap
BEFORE UPDATE OF pinned ON public.dm_messages
FOR EACH ROW
EXECUTE FUNCTION private.enforce_dm_pin_cap();
