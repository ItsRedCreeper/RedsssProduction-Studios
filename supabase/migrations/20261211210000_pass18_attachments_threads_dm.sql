-- Pass 18: attachment scope, thread name leak, immutable thread_id,
-- group DM block invites, reveal/block, mention/reply dedupe, Google link gate,
-- SEND_MESSAGES required for author edits.

-- ---------------------------------------------------------------------------
-- 1) Attachments: destination must match object folder (unless verified forward).
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS private.attachment_path_allowed(text, uuid, uuid, uuid);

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
AS $function$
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
    -- Cross-channel paste blocked unless this is a verified forward.
    IF NOT COALESCE(p_is_forward, false)
       AND (p_channel_id IS NULL OR p_channel_id IS DISTINCT FROM scope_id) THEN
      RETURN false;
    END IF;
    -- Own upload into the matching channel (or verified forward of own/other file).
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

  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_message_attachment_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  item jsonb;
  next_items jsonb := '[]'::jsonb;
  url text;
  channel_id uuid;
  conversation_id uuid;
  is_forward boolean;
BEGIN
  IF TG_TABLE_NAME = 'messages' THEN
    channel_id := NEW.channel_id;
    conversation_id := NULL;
    is_forward := NEW.forwarded_from IS NOT NULL;
  ELSE
    channel_id := NULL;
    conversation_id := NEW.conversation_id;
    is_forward := false;
  END IF;

  IF NEW.attachment_url IS NOT NULL THEN
    NEW.attachment_url := private.strip_signed_attachment_url(NEW.attachment_url);
  END IF;

  IF NEW.attachments IS NOT NULL AND jsonb_typeof(NEW.attachments) = 'array' THEN
    FOR item IN SELECT value FROM jsonb_array_elements(NEW.attachments)
    LOOP
      url := item ->> 'url';
      IF url IS NOT NULL THEN
        item := jsonb_set(item, '{url}', to_jsonb(private.strip_signed_attachment_url(url)));
      END IF;
      next_items := next_items || jsonb_build_array(item);
    END LOOP;
    NEW.attachments := next_items;
  END IF;

  IF TG_OP = 'UPDATE'
     AND private.strip_signed_attachment_url(OLD.attachment_url) IS NOT DISTINCT FROM NEW.attachment_url
     AND OLD.attachments IS NOT DISTINCT FROM NEW.attachments THEN
    RETURN NEW;
  END IF;

  IF NEW.attachment_url IS NOT NULL
     AND NOT private.attachment_path_allowed(
       NEW.attachment_url, NEW.user_id, channel_id, conversation_id, is_forward
     ) THEN
    RAISE EXCEPTION 'Attachment is not available to share';
  END IF;

  IF NEW.attachments IS NOT NULL AND jsonb_typeof(NEW.attachments) = 'array' THEN
    FOR item IN SELECT value FROM jsonb_array_elements(NEW.attachments)
    LOOP
      url := item ->> 'url';
      IF url IS NOT NULL
         AND NOT private.attachment_path_allowed(
           url, NEW.user_id, channel_id, conversation_id, is_forward
         ) THEN
        RAISE EXCEPTION 'Attachment is not available to share';
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

-- Storage: no uploader bypass of READ_MESSAGE_HISTORY; mentioning message
-- must live in the same channel/DM folder as the object.
DROP POLICY IF EXISTS "message_attachments_read_scoped" ON storage.objects;
CREATE POLICY "message_attachments_read_scoped"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    -- Own uploads in a channel the viewer can still see (preview before message insert).
    (
      (storage.foldername(name))[1] = 'c'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(
        (NULLIF((storage.foldername(name))[2], ''))::uuid, 'VIEW_CHANNEL'
      )
    )
    OR (
      (storage.foldername(name))[1] = 'c'
      AND private.has_channel_permission(
        (NULLIF((storage.foldername(name))[2], ''))::uuid, 'VIEW_CHANNEL'
      )
      AND (
        private.has_channel_permission(
          (NULLIF((storage.foldername(name))[2], ''))::uuid, 'READ_MESSAGE_HISTORY'
        )
        OR created_at >= (now() - interval '1 minute')
      )
      AND NOT private.viewer_hides_author(
        (NULLIF((storage.foldername(name))[3], ''))::uuid
      )
      AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.channel_id = (NULLIF((storage.foldername(name))[2], ''))::uuid
          AND (
            private.attachment_mentions(coalesce(m.attachment_url, ''), storage.objects.name)
            OR private.attachment_mentions(coalesce(m.attachments::text, ''), storage.objects.name)
          )
          AND NOT private.viewer_hides_author(m.user_id)
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND public.is_dm_participant((NULLIF((storage.foldername(name))[2], ''))::uuid)
      AND NOT private.users_are_blocked(
        (SELECT auth.uid()), (NULLIF((storage.foldername(name))[3], ''))::uuid
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.ignored_users iu
        WHERE iu.ignorer_id = (SELECT auth.uid())
          AND iu.ignored_id = (NULLIF((storage.foldername(name))[3], ''))::uuid
      )
      AND (
        (storage.foldername(name))[3] = (SELECT auth.uid())::text
        OR EXISTS (
          SELECT 1
          FROM public.dm_messages d
          WHERE d.conversation_id = (NULLIF((storage.foldername(name))[2], ''))::uuid
            AND (
              private.attachment_mentions(coalesce(d.attachment_url, ''), storage.objects.name)
              OR private.attachment_mentions(coalesce(d.attachments::text, ''), storage.objects.name)
            )
            AND NOT private.viewer_hides_author(d.user_id)
        )
      )
    )
    OR (
      -- Forwarded into another channel: allow when a visible forward mentions the path.
      (storage.foldername(name))[1] = 'c'
      AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.forwarded_from IS NOT NULL
          AND (
            private.attachment_mentions(coalesce(m.attachment_url, ''), storage.objects.name)
            OR private.attachment_mentions(coalesce(m.attachments::text, ''), storage.objects.name)
          )
          AND private.has_channel_permission_for(
            (SELECT auth.uid()), m.channel_id, 'VIEW_CHANNEL'
          )
          AND (
            private.has_channel_permission_for(
              (SELECT auth.uid()), m.channel_id, 'READ_MESSAGE_HISTORY'
            )
            OR m.created_at >= now() - interval '1 minute'
          )
          AND NOT private.viewer_hides_author(m.user_id)
      )
      AND NOT private.viewer_hides_author(
        (NULLIF((storage.foldername(name))[3], ''))::uuid
      )
    )
  )
);

-- ---------------------------------------------------------------------------
-- 2) Threads: require starter; hide names without readable starter.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "threads_insert" ON public.channel_threads;
CREATE POLICY "threads_insert"
ON public.channel_threads
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = creator_id
  AND EXISTS (
    SELECT 1 FROM public.channels c
    WHERE c.id = channel_threads.channel_id
      AND c.server_id = channel_threads.server_id
  )
  AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
  AND private.has_channel_permission(channel_id, 'SEND_MESSAGES')
  AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
  AND starter_message_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.messages m
    WHERE m.id = channel_threads.starter_message_id
      AND m.channel_id = channel_threads.channel_id
  )
  AND char_length(COALESCE(name, '')) <= 100
);

CREATE OR REPLACE FUNCTION public.list_channel_threads(p_server_id uuid)
RETURNS TABLE (
  id uuid,
  channel_id uuid,
  server_id uuid,
  starter_message_id uuid,
  name text,
  creator_id uuid,
  archived boolean,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    t.id,
    t.channel_id,
    t.server_id,
    t.starter_message_id,
    CASE
      WHEN t.starter_message_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.id = t.starter_message_id
          AND m.channel_id = t.channel_id
          AND private.has_channel_permission_for(auth.uid(), m.channel_id, 'VIEW_CHANNEL')
          AND (
            private.has_channel_permission_for(auth.uid(), m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND NOT private.viewer_hides_author(m.user_id)
      ) THEN t.name
      ELSE 'Thread'
    END AS name,
    t.creator_id,
    t.archived,
    t.created_at
  FROM public.channel_threads t
  WHERE t.server_id = p_server_id
    AND auth.uid() IS NOT NULL
    AND private.is_server_member(t.server_id)
    AND (
      private.has_server_permission(t.server_id, 'ADMINISTRATOR')
      OR private.has_channel_permission(t.channel_id, 'VIEW_CHANNEL')
      OR EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = t.server_id AND s.owner_id = auth.uid()
      )
    );
$$;

-- Freeze thread_id after insert (no pull-to-main / hide-in-thread).
CREATE OR REPLACE FUNCTION public.enforce_message_immutable_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.channel_id IS DISTINCT FROM OLD.channel_id THEN
    RAISE EXCEPTION 'Cannot move a message to another channel';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Cannot change message author';
  END IF;
  IF NEW.is_system IS DISTINCT FROM OLD.is_system THEN
    RAISE EXCEPTION 'Cannot change system flag';
  END IF;
  IF NEW.message_kind IS DISTINCT FROM OLD.message_kind THEN
    RAISE EXCEPTION 'Cannot change message kind';
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot change message timestamp';
  END IF;
  IF NEW.thread_id IS DISTINCT FROM OLD.thread_id THEN
    RAISE EXCEPTION 'Cannot move a message between thread and channel';
  END IF;
  RETURN NEW;
END;
$$;

-- Author edits require SEND_MESSAGES (timeout already gated elsewhere).
CREATE OR REPLACE FUNCTION public.enforce_message_content_author_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.poll IS NOT DISTINCT FROM OLD.poll
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from THEN
    RETURN NEW;
  END IF;

  IF v_uid IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Only the author can edit message content';
  END IF;
  IF NOT private.has_channel_permission_for(v_uid, OLD.channel_id, 'SEND_MESSAGES') THEN
    RAISE EXCEPTION 'missing send permission';
  END IF;
  IF private.member_is_timed_out(
    (SELECT c.server_id FROM public.channels c WHERE c.id = OLD.channel_id),
    v_uid
  ) THEN
    RAISE EXCEPTION 'timed out';
  END IF;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3) Group DM invites: reject if any existing member is blocked with the invitee.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.dm_participants_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_group boolean;
  v_owner uuid;
  v_count integer;
BEGIN
  IF current_setting('app.dm_bypass', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT COALESCE(d.is_group, false), d.owner_id
  INTO v_is_group, v_owner
  FROM public.dm_conversations d
  WHERE d.id = NEW.conversation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found';
  END IF;

  SELECT COUNT(*)::int INTO v_count
  FROM public.dm_participants p
  WHERE p.conversation_id = NEW.conversation_id;

  IF NEW.user_id IS DISTINCT FROM v_uid THEN
    IF NOT public.is_dm_participant(NEW.conversation_id) THEN
      RAISE EXCEPTION 'Not a DM participant';
    END IF;
    IF public.are_users_blocked(v_uid, NEW.user_id) THEN
      RAISE EXCEPTION 'Cannot add a blocked user';
    END IF;
    IF private.users_are_ignored(v_uid, NEW.user_id) THEN
      RAISE EXCEPTION 'Cannot add an ignored user';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = NEW.conversation_id
        AND p.user_id IS DISTINCT FROM NEW.user_id
        AND (
          private.users_are_blocked(p.user_id, NEW.user_id)
          OR private.users_are_ignored(p.user_id, NEW.user_id)
          OR private.users_are_ignored(NEW.user_id, p.user_id)
        )
    ) THEN
      RAISE EXCEPTION 'Cannot add a user blocked with a group member';
    END IF;
    IF v_is_group THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.status = 'accepted'
          AND (
            (f.user_id = v_uid AND f.friend_id = NEW.user_id)
            OR (f.user_id = NEW.user_id AND f.friend_id = v_uid)
          )
      ) THEN
        RAISE EXCEPTION 'Group DMs can only include friends';
      END IF;
      RETURN NEW;
    END IF;
    IF v_count = 1 THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot add members to a 1:1 DM';
  END IF;

  IF v_count = 0 THEN
    IF v_owner IS NOT NULL AND v_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Cannot join this DM';
    END IF;
    RETURN NEW;
  END IF;

  IF public.is_dm_participant(NEW.conversation_id) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cannot join this DM';
END;
$$;

-- Reveal: do not unhide participants blocked with the message author.
CREATE OR REPLACE FUNCTION private.reveal_dm_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.dm_participants p
    SET hidden = false
  WHERE p.conversation_id = NEW.conversation_id
    AND p.hidden = true
    AND p.user_id IS DISTINCT FROM NEW.user_id
    AND NOT private.users_are_blocked(p.user_id, NEW.user_id)
    AND NOT private.users_are_ignored(p.user_id, NEW.user_id);
  -- Author's own hidden row still opens for them.
  UPDATE public.dm_participants p
    SET hidden = false
  WHERE p.conversation_id = NEW.conversation_id
    AND p.hidden = true
    AND p.user_id = NEW.user_id;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4) Mention / reply notification dedupe + hidden DM skip.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_message_mentions(
  p_message_id uuid,
  p_channel_id uuid,
  p_author_id uuid,
  p_content text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server_id uuid;
  v_server_name text;
  v_channel_name text;
  v_author text;
  v_thread_id uuid;
  v_stored text;
  v_msg_channel uuid;
  v_msg_author uuid;
  mention_user uuid;
  mention_role uuid;
  target record;
  v_link text;
  v_body text;
  v_title text;
  v_meta jsonb;
  v_can_mention_everyone boolean;
  v_everyone boolean;
  v_here boolean;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  SELECT m.content, m.thread_id, m.channel_id, m.user_id
  INTO v_stored, v_thread_id, v_msg_channel, v_msg_author
  FROM public.messages m
  WHERE m.id = p_message_id;

  IF v_stored IS NULL OR v_msg_author IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'message not found';
  END IF;
  IF v_msg_channel IS DISTINCT FROM p_channel_id THEN
    RAISE EXCEPTION 'channel mismatch';
  END IF;
  p_content := v_stored;

  IF NOT private.has_channel_permission_for(p_author_id, p_channel_id, 'VIEW_CHANNEL')
     OR NOT private.has_channel_permission_for(p_author_id, p_channel_id, 'SEND_MESSAGES') THEN
    RAISE EXCEPTION 'missing channel permission';
  END IF;

  IF private.member_is_timed_out(
    (SELECT c.server_id FROM public.channels c WHERE c.id = p_channel_id),
    p_author_id
  ) THEN
    RAISE EXCEPTION 'timed out';
  END IF;

  v_can_mention_everyone := private.has_channel_permission_for(
    p_author_id, p_channel_id, 'MENTION_EVERYONE'
  );

  SELECT c.server_id, c.name, s.name
    INTO v_server_id, v_channel_name, v_server_name
  FROM public.channels c
  JOIN public.servers s ON s.id = c.server_id
  WHERE c.id = p_channel_id;
  IF v_server_id IS NULL THEN RETURN; END IF;

  SELECT username INTO v_author FROM public.profiles WHERE id = p_author_id;
  v_link := '/messenger/channels/' || v_server_id::text || '/' || p_channel_id::text
    || '?msg=' || p_message_id::text;
  IF v_thread_id IS NOT NULL THEN
    v_link := v_link || '&thread=' || v_thread_id::text;
  END IF;
  v_body := left(
    regexp_replace(
      regexp_replace(COALESCE(p_content, ''), '<a?:([A-Za-z0-9_]+):[0-9a-fA-F-]{36}>', ':\1:', 'g'),
      '<[^>]+>',
      '',
      'g'
    ),
    160
  );
  v_title := 'You were mentioned in #' || COALESCE(v_channel_name, 'channel') || ' · ' || COALESCE(v_server_name, 'Server');
  v_meta := jsonb_build_object(
    'message_id', p_message_id,
    'channel_id', p_channel_id,
    'server_id', v_server_id,
    'actor_id', p_author_id,
    'actor_name', v_author,
    'channel_name', v_channel_name,
    'server_name', v_server_name
  );
  IF v_thread_id IS NOT NULL THEN
    v_meta := v_meta || jsonb_build_object('thread_id', v_thread_id);
  END IF;

  FOR mention_user IN
    SELECT DISTINCT (m)[1]::uuid
    FROM regexp_matches(p_content, '<@(?!&)([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    IF mention_user = p_author_id THEN CONTINUE; END IF;
    IF public.are_users_blocked(p_author_id, mention_user) THEN CONTINUE; END IF;
    IF public.are_users_ignored(p_author_id, mention_user) THEN CONTINUE; END IF;
    IF NOT private.has_channel_permission_for(mention_user, p_channel_id, 'VIEW_CHANNEL') THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.server_members sm
      WHERE sm.server_id = v_server_id AND sm.user_id = mention_user
    ) AND NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = mention_user
        AND n.type = 'mention'
        AND n.meta->>'message_id' = p_message_id::text
    ) THEN
      INSERT INTO public.notifications (user_id, type, title, body, link, meta)
      VALUES (mention_user, 'mention', v_title, v_body, v_link, v_meta);
    END IF;
  END LOOP;

  IF v_can_mention_everyone THEN
    FOR mention_role IN
      SELECT DISTINCT (m)[1]::uuid
      FROM regexp_matches(p_content, '<@&([0-9a-fA-F-]{36})>', 'g') AS m
    LOOP
      FOR target IN
        SELECT DISTINCT mr.user_id AS id
        FROM public.member_roles mr
        WHERE mr.server_id = v_server_id
          AND mr.role_id = mention_role
          AND mr.user_id <> p_author_id
      LOOP
        IF public.are_users_blocked(p_author_id, target.id) THEN CONTINUE; END IF;
        IF public.are_users_ignored(p_author_id, target.id) THEN CONTINUE; END IF;
        IF NOT private.has_channel_permission_for(target.id, p_channel_id, 'VIEW_CHANNEL') THEN
          CONTINUE;
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.user_id = target.id
            AND n.type = 'mention'
            AND n.meta->>'message_id' = p_message_id::text
        ) THEN
          CONTINUE;
        END IF;
        INSERT INTO public.notifications (user_id, type, title, body, link, meta)
        VALUES (
          target.id,
          'mention',
          v_title,
          v_body,
          v_link,
          v_meta || jsonb_build_object('role_mention', true)
        );
      END LOOP;
    END LOOP;

    v_everyone := p_content ~* '(^|[[:space:]])@everyone([[:space:]]|$)';
    v_here := p_content ~* '(^|[[:space:]])@here([[:space:]]|$)';
    IF v_everyone OR v_here THEN
      FOR target IN
        SELECT sm.user_id AS id
        FROM public.server_members sm
        JOIN public.profiles p ON p.id = sm.user_id
        WHERE sm.server_id = v_server_id
          AND sm.user_id <> p_author_id
          AND (
            v_everyone
            OR (
              COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
              AND p.last_seen_at IS NOT NULL
              AND p.last_seen_at > now() - interval '5 minutes'
            )
          )
      LOOP
        IF public.are_users_blocked(p_author_id, target.id) THEN CONTINUE; END IF;
        IF public.are_users_ignored(p_author_id, target.id) THEN CONTINUE; END IF;
        IF NOT private.has_channel_permission_for(target.id, p_channel_id, 'VIEW_CHANNEL') THEN
          CONTINUE;
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.user_id = target.id
            AND n.type = 'mention'
            AND n.meta->>'message_id' = p_message_id::text
        ) THEN
          CONTINUE;
        END IF;
        INSERT INTO public.notifications (user_id, type, title, body, link, meta)
        VALUES (
          target.id,
          'mention',
          v_title,
          v_body,
          v_link,
          v_meta || jsonb_build_object('everyone', v_everyone, 'here', v_here AND NOT v_everyone)
        );
      END LOOP;
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_message_reply(
  p_message_id uuid,
  p_author_id uuid,
  p_reply_to_id uuid,
  p_content text,
  p_channel_id uuid DEFAULT NULL,
  p_conversation_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_target uuid;
  v_author text;
  v_server_id uuid;
  v_server_name text;
  v_channel_name text;
  v_thread_id uuid;
  v_link text;
  v_title text;
  v_body text;
  v_meta jsonb;
  v_msg_channel uuid;
  v_msg_convo uuid;
  v_stored text;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF p_reply_to_id IS NULL THEN
    RETURN;
  END IF;

  IF p_channel_id IS NOT NULL THEN
    SELECT m.user_id, m.channel_id, m.content, m.thread_id
    INTO v_target, v_msg_channel, v_stored, v_thread_id
    FROM public.messages m
    WHERE m.id = p_message_id AND m.user_id = p_author_id;
    IF v_msg_channel IS DISTINCT FROM p_channel_id THEN
      RAISE EXCEPTION 'channel mismatch';
    END IF;
    SELECT m.user_id INTO v_target FROM public.messages m
    WHERE m.id = p_reply_to_id AND m.channel_id = p_channel_id;
    IF NOT private.has_channel_permission_for(p_author_id, p_channel_id, 'SEND_MESSAGES') THEN
      RAISE EXCEPTION 'missing send permission';
    END IF;
    p_content := COALESCE(v_stored, p_content);
  ELSIF p_conversation_id IS NOT NULL THEN
    IF NOT public.is_dm_participant(p_conversation_id) THEN
      RAISE EXCEPTION 'not a DM participant';
    END IF;
    SELECT m.user_id, m.conversation_id, m.content
    INTO v_target, v_msg_convo, v_stored
    FROM public.dm_messages m
    WHERE m.id = p_message_id AND m.user_id = p_author_id;
    IF v_msg_convo IS DISTINCT FROM p_conversation_id THEN
      RAISE EXCEPTION 'conversation mismatch';
    END IF;
    SELECT m.user_id INTO v_target FROM public.dm_messages m
    WHERE m.id = p_reply_to_id AND m.conversation_id = p_conversation_id;
    p_content := COALESCE(v_stored, p_content);
  END IF;

  IF v_target IS NULL OR v_target = p_author_id THEN
    RETURN;
  END IF;
  IF public.are_users_blocked(p_author_id, v_target) THEN
    RETURN;
  END IF;
  IF public.are_users_ignored(p_author_id, v_target) THEN
    RETURN;
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = p_conversation_id
        AND p.user_id = v_target
        AND COALESCE(p.hidden, false) = true
    ) THEN
      RETURN;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = v_target
      AND n.type = 'reply'
      AND n.meta->>'message_id' = p_message_id::text
  ) THEN
    RETURN;
  END IF;

  SELECT username INTO v_author FROM public.profiles WHERE id = p_author_id;
  v_body := left(
    regexp_replace(
      regexp_replace(COALESCE(p_content, ''), '<a?:([A-Za-z0-9_]+):[0-9a-fA-F-]{36}>', ':\1:', 'g'),
      '<[^>]+>',
      '',
      'g'
    ),
    160
  );

  IF p_channel_id IS NOT NULL THEN
    IF NOT private.has_channel_permission_for(v_target, p_channel_id, 'VIEW_CHANNEL') THEN
      RETURN;
    END IF;

    SELECT c.server_id, c.name, s.name
      INTO v_server_id, v_channel_name, v_server_name
    FROM public.channels c
    JOIN public.servers s ON s.id = c.server_id
    WHERE c.id = p_channel_id;

    v_link := '/messenger/channels/' || v_server_id::text || '/' || p_channel_id::text
      || '?msg=' || p_message_id::text;
    IF v_thread_id IS NOT NULL THEN
      v_link := v_link || '&thread=' || v_thread_id::text;
    END IF;
    v_title := COALESCE(v_author, 'Someone') || ' replied to you in ' || COALESCE(v_server_name, 'a server');
    v_meta := jsonb_build_object(
      'message_id', p_message_id,
      'channel_id', p_channel_id,
      'server_id', v_server_id,
      'actor_id', p_author_id,
      'actor_name', v_author,
      'channel_name', v_channel_name,
      'server_name', v_server_name
    );
    IF v_thread_id IS NOT NULL THEN
      v_meta := v_meta || jsonb_build_object('thread_id', v_thread_id);
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, link, meta)
    VALUES (
      v_target,
      'reply',
      v_title,
      CASE
        WHEN v_channel_name IS NOT NULL THEN '#' || v_channel_name || ' · ' || COALESCE(v_body, '')
        ELSE v_body
      END,
      v_link,
      v_meta
    );
  ELSIF p_conversation_id IS NOT NULL THEN
    v_link := '/messenger/channels/@me/' || p_conversation_id::text
      || '?msg=' || p_message_id::text;
    v_title := COALESCE(v_author, 'Someone') || ' replied to you';
    INSERT INTO public.notifications (user_id, type, title, body, link, meta)
    VALUES (
      v_target,
      'reply',
      v_title,
      v_body,
      v_link,
      jsonb_build_object(
        'message_id', p_message_id,
        'conversation_id', p_conversation_id,
        'actor_id', p_author_id,
        'actor_name', v_author
      )
    );
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5) Google auto-link stays pending until confirm (no 15-minute expiry).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pending_google_email_link()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'auth', 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  email_created timestamptz;
  google_created timestamptz;
  confirmed_raw text;
  confirmed_at timestamptz;
BEGIN
  IF uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.created_at INTO email_created
  FROM auth.identities i
  WHERE i.user_id = uid AND i.provider = 'email'
  ORDER BY i.created_at ASC
  LIMIT 1;

  SELECT i.created_at INTO google_created
  FROM auth.identities i
  WHERE i.user_id = uid AND i.provider = 'google'
  ORDER BY i.created_at DESC
  LIMIT 1;

  IF email_created IS NULL OR google_created IS NULL THEN
    RETURN false;
  END IF;

  -- Email account must clearly pre-exist the Google identity.
  IF email_created > google_created - interval '2 minutes' THEN
    RETURN false;
  END IF;

  SELECT u.raw_user_meta_data ->> 'google_link_confirmed_at'
  INTO confirmed_raw
  FROM auth.users u
  WHERE u.id = uid;

  IF confirmed_raw IS NOT NULL AND length(trim(confirmed_raw)) > 0 THEN
    BEGIN
      confirmed_at := confirmed_raw::timestamptz;
      IF confirmed_at >= google_created THEN
        RETURN false;
      END IF;
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END IF;

  RETURN true;
END;
$function$;
