-- Managers can read messages from authors they blocked or ignored, so pin,
-- edit, and delete are not blocked by a personal hide. Channel attachment
-- reads follow the mentioning message time. Poll text gets the same caps as
-- the composer.

CREATE OR REPLACE FUNCTION private.viewer_can_read_channel_author(
  p_channel_id uuid,
  p_author uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    NOT private.viewer_hides_author(p_author)
    OR private.has_channel_permission(p_channel_id, 'MANAGE_MESSAGES');
$$;

REVOKE ALL ON FUNCTION private.viewer_can_read_channel_author(uuid, uuid) FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Members can view messages" ON public.messages;
CREATE POLICY "Members can view messages"
ON public.messages
FOR SELECT
TO authenticated
USING (
  private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
  AND (
    private.has_channel_permission(channel_id, 'READ_MESSAGE_HISTORY')
    OR created_at >= now() - interval '1 minute'
  )
  AND private.viewer_can_read_channel_author(channel_id, user_id)
);

CREATE OR REPLACE FUNCTION public.get_channel_messages(
  p_channel_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamp with time zone DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
        WHEN private.viewer_hides_author(parent.user_id) AND NOT v_manage THEN
          jsonb_build_object(
            'id', parent.id,
            'content', '',
            'user_id', parent.user_id,
            'profiles', NULL
          )
        WHEN NOT v_history AND parent.created_at < now() - interval '1 minute' THEN NULL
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
      ON parent.id = m.reply_to_id AND parent.channel_id = m.channel_id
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
      AND NOT private.viewer_hides_author(rx.user_id);
  END IF;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'reactions', v_reactions
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_message_poll_shape()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_opts jsonb;
  v_elem jsonb;
  v_len int;
BEGIN
  IF NEW.message_kind IS DISTINCT FROM 'poll' THEN
    RETURN NEW;
  END IF;

  IF NEW.poll IS NULL OR jsonb_typeof(NEW.poll) <> 'object' THEN
    RAISE EXCEPTION 'Poll payload must be a JSON object';
  END IF;

  IF jsonb_typeof(NEW.poll -> 'question') <> 'string' THEN
    RAISE EXCEPTION 'Poll question must be a string';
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
    IF char_length(v_elem #>> '{}') > 100 THEN
      RAISE EXCEPTION 'Poll option is too long';
    END IF;
  END LOOP;

  IF (NEW.poll ? 'allowMultiple')
     AND jsonb_typeof(NEW.poll -> 'allowMultiple') <> 'boolean' THEN
    RAISE EXCEPTION 'Poll allowMultiple must be a boolean';
  END IF;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "message_attachments_read_scoped" ON storage.objects;
CREATE POLICY "message_attachments_read_scoped"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND (storage.foldername(name))[3] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND (
    (
      (storage.foldername(name))[1] = 'c'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
      AND (
        private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'READ_MESSAGE_HISTORY')
        OR created_at >= now() - interval '1 minute'
        OR EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE m.channel_id = ((storage.foldername(name))[2])::uuid
            AND m.user_id = (SELECT auth.uid())
            AND (
              private.attachment_mentions(COALESCE(m.attachment_url, ''), name)
              OR private.attachment_mentions(COALESCE(m.attachments::text, ''), name)
            )
            AND (
              private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
              OR m.created_at >= now() - interval '1 minute'
            )
        )
      )
    )
    OR (
      (storage.foldername(name))[1] = 'c'
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
      AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.channel_id = ((storage.foldername(name))[2])::uuid
          AND (
            private.attachment_mentions(COALESCE(m.attachment_url, ''), name)
            OR private.attachment_mentions(COALESCE(m.attachments::text, ''), name)
          )
          AND (
            private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND is_dm_participant(((storage.foldername(name))[2])::uuid)
      AND NOT private.users_are_blocked((SELECT auth.uid()), ((storage.foldername(name))[3])::uuid)
      AND NOT EXISTS (
        SELECT 1
        FROM public.ignored_users iu
        WHERE iu.ignorer_id = (SELECT auth.uid())
          AND iu.ignored_id = ((storage.foldername(name))[3])::uuid
      )
      AND (
        EXISTS (
          SELECT 1
          FROM public.dm_conversations d
          WHERE d.id = ((storage.foldername(name))[2])::uuid
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT private.dm_conversation_peer_blocked(((storage.foldername(name))[2])::uuid)
      )
      AND (
        (storage.foldername(name))[3] = (SELECT auth.uid())::text
        OR EXISTS (
          SELECT 1
          FROM public.dm_messages d
          WHERE d.conversation_id = ((storage.foldername(name))[2])::uuid
            AND (
              private.attachment_mentions(COALESCE(d.attachment_url, ''), name)
              OR private.attachment_mentions(COALESCE(d.attachments::text, ''), name)
            )
            AND NOT private.viewer_hides_author(d.user_id)
        )
      )
    )
    OR (
      (storage.foldername(name))[1] = ANY (ARRAY['c', 'd'])
      AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
      AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.forwarded_from IS NOT NULL
          AND (
            private.attachment_mentions(COALESCE(m.attachment_url, ''), name)
            OR private.attachment_mentions(COALESCE(m.attachments::text, ''), name)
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
      (storage.foldername(name))[1] = ANY (ARRAY['c', 'd'])
      AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
      AND EXISTS (
        SELECT 1
        FROM public.dm_messages d
        WHERE d.forwarded_from IS NOT NULL
          AND (
            private.attachment_mentions(COALESCE(d.attachment_url, ''), name)
            OR private.attachment_mentions(COALESCE(d.attachments::text, ''), name)
          )
          AND is_dm_participant(d.conversation_id)
          AND NOT private.viewer_hides_author(d.user_id)
      )
    )
  )
);
