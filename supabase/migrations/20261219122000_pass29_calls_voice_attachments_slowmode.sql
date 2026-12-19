-- Pass 29: bind call/voice realtime writes, allow verified DM forwards,
-- restore legacy attachment reads, and close slowmode races.

CREATE OR REPLACE FUNCTION private.can_use_realtime_topic(p_topic text, p_write boolean)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_topic text := p_topic;
BEGIN
  IF v_uid IS NULL OR v_topic IS NULL THEN
    RETURN false;
  END IF;
  IF left(v_topic, 9) = 'realtime:' THEN
    v_topic := substr(v_topic, 10);
  END IF;

  IF v_topic LIKE 'call-inbox:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'call-inbox:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    IF NOT COALESCE(p_write, false) THEN
      RETURN v_id = v_uid;
    END IF;
    IF v_id = v_uid THEN
      RETURN true;
    END IF;
    IF private.users_are_blocked(v_uid, v_id)
       OR private.users_are_ignored(v_uid, v_id)
       OR private.users_are_ignored(v_id, v_uid) THEN
      RETURN false;
    END IF;
    -- Inbox writes are only for a live call the publisher shares with the recipient.
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_call_sessions s
      JOIN public.dm_participants me
        ON me.conversation_id = s.conversation_id
       AND me.user_id = v_uid
       AND COALESCE(me.hidden, false) = false
      JOIN public.dm_participants them
        ON them.conversation_id = s.conversation_id
       AND them.user_id = v_id
       AND COALESCE(them.hidden, false) = false
    );
  END IF;

  IF v_topic LIKE 'call-ctrl:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'call-ctrl:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = v_id
        AND p.user_id = v_uid
        AND COALESCE(p.hidden, false) = false
    ) AND (
      EXISTS (SELECT 1 FROM public.dm_conversations d WHERE d.id = v_id AND COALESCE(d.is_group, false))
      OR NOT public.dm_conversation_peer_blocked_or_ignored(v_id)
    );
  END IF;

  IF v_topic LIKE 'typing:dm:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'typing:dm:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = v_id
        AND p.user_id = v_uid
        AND COALESCE(p.hidden, false) = false
    ) AND (
      EXISTS (SELECT 1 FROM public.dm_conversations d WHERE d.id = v_id AND COALESCE(d.is_group, false))
      OR NOT public.dm_conversation_peer_blocked_or_ignored(v_id)
    );
  END IF;

  IF v_topic LIKE 'typing:channel:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'typing:channel:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  IF v_topic LIKE 'voice-speaking:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'voice-speaking:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    IF COALESCE(p_write, false) THEN
      RETURN EXISTS (
        SELECT 1
        FROM public.voice_states vs
        WHERE vs.user_id = v_uid
          AND vs.channel_id = v_id
      );
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  IF v_topic LIKE 'voice-roster:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'voice-roster:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_message_attachment_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
     )
     AND NOT (
       TG_TABLE_NAME = 'dm_messages'
       AND private.attachment_path_allowed(
         NEW.attachment_url, NEW.user_id, channel_id, conversation_id, true
       )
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
         )
         AND NOT (
           TG_TABLE_NAME = 'dm_messages'
           AND private.attachment_path_allowed(
             url, NEW.user_id, channel_id, conversation_id, true
           )
         ) THEN
        RAISE EXCEPTION 'Attachment is not available to share';
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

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

  -- Legacy {uploaderId}/{file} objects stay readable only through a message the viewer can read.
  IF parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND array_length(parts, 1) = 2 THEN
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

DROP POLICY IF EXISTS message_attachments_read_legacy ON storage.objects;
CREATE POLICY message_attachments_read_legacy
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'message-attachments'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND coalesce(array_length(storage.foldername(name), 1), 0) = 1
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
        FROM public.dm_messages d
        WHERE (
            private.attachment_mentions(coalesce(d.attachment_url, ''), objects.name)
            OR private.attachment_mentions(coalesce(d.attachments::text, ''), objects.name)
          )
          AND public.is_dm_participant(d.conversation_id)
          AND NOT private.viewer_hides_author(d.user_id)
      )
    )
  );

CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NEW.nickname IS NULL OR length(btrim(NEW.nickname)) = 0 THEN
    NEW.nickname := NULL;
    RETURN NEW;
  END IF;
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = v_uid AND (
    private.has_server_permission(NEW.server_id, 'CHANGE_NICKNAME')
    OR private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Missing Change Nickname permission';
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_server_member_nickname_insert ON public.server_members;
CREATE TRIGGER trg_enforce_server_member_nickname_insert
BEFORE INSERT ON public.server_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_server_member_nickname_insert();

CREATE TABLE IF NOT EXISTS private.channel_slowmode_clock (
  channel_id uuid NOT NULL REFERENCES public.channels (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  last_sent_at timestamptz NOT NULL,
  PRIMARY KEY (channel_id, user_id)
);

REVOKE ALL ON TABLE private.channel_slowmode_clock FROM PUBLIC, anon, authenticated;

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
     OR private.has_server_permission(v_server_id, 'MANAGE_CHANNELS')
     OR private.has_server_permission(v_server_id, 'MANAGE_MESSAGES') THEN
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
