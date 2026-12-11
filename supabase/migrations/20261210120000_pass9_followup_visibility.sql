-- Pass 9 follow-up: attachment scope, activity names, blocks, reactions, timeouts.

CREATE OR REPLACE FUNCTION private.attachment_storage_path(p_url text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  marker text := '/message-attachments/';
  idx integer;
  raw text;
BEGIN
  IF p_url IS NULL OR position(marker IN p_url) = 0 THEN
    RETURN NULL;
  END IF;
  idx := position(marker IN p_url);
  raw := substr(p_url, idx + length(marker));
  raw := split_part(raw, '?', 1);
  raw := split_part(raw, '#', 1);
  RETURN NULLIF(raw, '');
END;
$$;

CREATE OR REPLACE FUNCTION private.strip_signed_attachment_url(p_url text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN p_url IS NULL THEN NULL
    WHEN position('/message-attachments/' IN p_url) = 0 THEN p_url
    ELSE split_part(p_url, '?', 1)
  END;
$$;

CREATE OR REPLACE FUNCTION private.attachment_path_allowed(
  p_url text,
  p_user_id uuid,
  p_channel_id uuid,
  p_conversation_id uuid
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
    -- Non-storage attachment URLs are not bearer tokens for private files.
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

  IF uploader = p_user_id::text THEN
    RETURN true;
  END IF;

  IF parts[1] = 'c' AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF private.has_channel_permission_for(p_user_id, scope_id, 'VIEW_CHANNEL')
       AND NOT private.viewer_hides_author(NULLIF(uploader, '')::uuid) THEN
      RETURN true;
    END IF;
  END IF;

  IF parts[1] = 'd' AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF public.is_dm_participant(scope_id) THEN
      RETURN true;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE (
      position(path IN coalesce(m.attachment_url, '')) > 0
      OR position(path IN coalesce(m.attachments::text, '')) > 0
    )
    AND private.has_channel_permission_for(p_user_id, m.channel_id, 'VIEW_CHANNEL')
    AND NOT private.viewer_hides_author(m.user_id)
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.dm_messages d
    WHERE (
      position(path IN coalesce(d.attachment_url, '')) > 0
      OR position(path IN coalesce(d.attachments::text, '')) > 0
    )
    AND public.is_dm_participant(d.conversation_id)
    AND NOT private.viewer_hides_author(d.user_id)
  ) THEN
    RETURN true;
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
BEGIN
  IF TG_TABLE_NAME = 'messages' THEN
    channel_id := NEW.channel_id;
    conversation_id := NULL;
  ELSE
    channel_id := NULL;
    conversation_id := NEW.conversation_id;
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
     AND NOT private.attachment_path_allowed(NEW.attachment_url, NEW.user_id, channel_id, conversation_id) THEN
    RAISE EXCEPTION 'Attachment is not available to share';
  END IF;

  IF NEW.attachments IS NOT NULL AND jsonb_typeof(NEW.attachments) = 'array' THEN
    FOR item IN SELECT value FROM jsonb_array_elements(NEW.attachments)
    LOOP
      url := item ->> 'url';
      IF url IS NOT NULL
         AND NOT private.attachment_path_allowed(url, NEW.user_id, channel_id, conversation_id) THEN
        RAISE EXCEPTION 'Attachment is not available to share';
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

ALTER TABLE public.messages DISABLE TRIGGER USER;
ALTER TABLE public.dm_messages DISABLE TRIGGER USER;

UPDATE public.messages
SET attachment_url = private.strip_signed_attachment_url(attachment_url)
WHERE attachment_url LIKE '%/message-attachments/%?%';

UPDATE public.dm_messages
SET attachment_url = private.strip_signed_attachment_url(attachment_url)
WHERE attachment_url LIKE '%/message-attachments/%?%';

UPDATE public.messages
SET attachments = (
  SELECT COALESCE(jsonb_agg(
    CASE
      WHEN jsonb_typeof(item) = 'object' AND item ? 'url'
        THEN jsonb_set(item, '{url}', to_jsonb(private.strip_signed_attachment_url(item->>'url')))
      ELSE item
    END
  ), '[]'::jsonb)
  FROM jsonb_array_elements(attachments) AS item
)
WHERE jsonb_typeof(attachments) = 'array'
  AND attachments::text LIKE '%/message-attachments/%?%';

UPDATE public.dm_messages
SET attachments = (
  SELECT COALESCE(jsonb_agg(
    CASE
      WHEN jsonb_typeof(item) = 'object' AND item ? 'url'
        THEN jsonb_set(item, '{url}', to_jsonb(private.strip_signed_attachment_url(item->>'url')))
      ELSE item
    END
  ), '[]'::jsonb)
  FROM jsonb_array_elements(attachments) AS item
)
WHERE jsonb_typeof(attachments) = 'array'
  AND attachments::text LIKE '%/message-attachments/%?%';

ALTER TABLE public.messages ENABLE TRIGGER USER;
ALTER TABLE public.dm_messages ENABLE TRIGGER USER;

DROP TRIGGER IF EXISTS trg_enforce_message_attachment_scope ON public.messages;
CREATE TRIGGER trg_enforce_message_attachment_scope
BEFORE INSERT OR UPDATE ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_attachment_scope();

DROP TRIGGER IF EXISTS trg_enforce_dm_attachment_scope ON public.dm_messages;
CREATE TRIGGER trg_enforce_dm_attachment_scope
BEFORE INSERT OR UPDATE ON public.dm_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_attachment_scope();

-- Destination viewers can read a file when it is attached to a message they can already see.
DROP POLICY IF EXISTS "message_attachments_read_scoped" ON storage.objects;
CREATE POLICY "message_attachments_read_scoped"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'c'
      AND private.has_channel_permission((NULLIF((storage.foldername(name))[2], ''))::uuid, 'VIEW_CHANNEL')
      AND (
        private.has_channel_permission((NULLIF((storage.foldername(name))[2], ''))::uuid, 'READ_MESSAGE_HISTORY')
        OR created_at >= (now() - interval '1 minute')
        OR (storage.foldername(name))[3] = (SELECT auth.uid())::text
      )
      AND NOT private.viewer_hides_author((NULLIF((storage.foldername(name))[3], ''))::uuid)
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND public.is_dm_participant((NULLIF((storage.foldername(name))[2], ''))::uuid)
      AND NOT private.users_are_blocked((SELECT auth.uid()), (NULLIF((storage.foldername(name))[3], ''))::uuid)
      AND NOT EXISTS (
        SELECT 1 FROM public.ignored_users iu
        WHERE iu.ignorer_id = (SELECT auth.uid())
          AND iu.ignored_id = (NULLIF((storage.foldername(name))[3], ''))::uuid
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE (
        position(storage.objects.name IN coalesce(m.attachment_url, '')) > 0
        OR position(storage.objects.name IN coalesce(m.attachments::text, '')) > 0
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.dm_messages d
      WHERE (
        position(storage.objects.name IN coalesce(d.attachment_url, '')) > 0
        OR position(storage.objects.name IN coalesce(d.attachments::text, '')) > 0
      )
    )
  )
);

CREATE OR REPLACE FUNCTION private.channel_hidden_from_everyone(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
  v_overrides jsonb;
  v_role uuid;
  v_perms jsonb;
  v_view boolean;
  v_ov boolean;
BEGIN
  SELECT
    c.server_id,
    CASE
      WHEN COALESCE(c.permissions_synced, false) AND c.category_id IS NOT NULL
        THEN COALESCE(cat.permission_overrides, '{}'::jsonb)
      ELSE COALESCE(c.permission_overrides, '{}'::jsonb)
    END
  INTO v_server, v_overrides
  FROM public.channels c
  LEFT JOIN public.channel_categories cat ON cat.id = c.category_id
  WHERE c.id = p_channel_id;

  IF v_server IS NULL THEN
    RETURN true;
  END IF;

  SELECT r.id, r.permissions INTO v_role, v_perms
  FROM public.roles r
  WHERE r.server_id = v_server AND r.is_default
  LIMIT 1;

  v_view := private.jsonb_flag(v_perms, 'VIEW_CHANNEL');
  IF v_role IS NULL THEN
    v_view := true;
  END IF;
  v_ov := private.override_flag(v_overrides, '@everyone', 'VIEW_CHANNEL');
  IF v_ov IS NOT NULL THEN
    v_view := v_ov;
  END IF;
  IF v_role IS NOT NULL THEN
    v_ov := private.override_flag(v_overrides, v_role::text, 'VIEW_CHANNEL');
    IF v_ov IS FALSE THEN
      v_view := false;
    END IF;
    IF v_ov IS TRUE THEN
      v_view := true;
    END IF;
  END IF;
  RETURN NOT COALESCE(v_view, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_user_activity(
  p_activity_type text,
  p_context_id text DEFAULT NULL,
  p_context_name text DEFAULT NULL,
  p_context_extra text DEFAULT NULL,
  p_is_public boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_channel uuid;
  v_name text := p_context_name;
  v_extra text := p_context_extra;
  v_server_name text;
BEGIN
  IF coalesce(p_activity_type, '') IN ('server', 'voice')
     AND p_context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_channel := p_context_extra::uuid;
    IF EXISTS (
      SELECT 1 FROM public.channels c
      WHERE c.id = v_channel
        AND (p_context_id IS NULL OR c.server_id::text = p_context_id)
    ) AND private.channel_hidden_from_everyone(v_channel) THEN
      SELECT s.name INTO v_server_name
      FROM public.channels c
      JOIN public.servers s ON s.id = c.server_id
      WHERE c.id = v_channel;
      v_name := COALESCE(v_server_name, p_context_name);
      v_extra := NULL;
    END IF;
  END IF;

  INSERT INTO public.user_activity (
    user_id, activity_type, context_id, context_name, context_extra, is_public_context, updated_at
  ) VALUES (
    auth.uid(), coalesce(nullif(trim(p_activity_type), ''), 'other'),
    p_context_id, v_name, v_extra, coalesce(p_is_public, true), now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    activity_type = excluded.activity_type,
    context_id = excluded.context_id,
    context_name = excluded.context_name,
    context_extra = excluded.context_extra,
    is_public_context = excluded.is_public_context,
    updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.get_mutual_servers(other_user_id uuid)
RETURNS TABLE(id uuid, name text, icon_url text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT s.id, s.name, s.icon_url
  FROM public.server_members mine
  JOIN public.server_members theirs
    ON theirs.server_id = mine.server_id
   AND theirs.user_id = other_user_id
  JOIN public.servers s ON s.id = mine.server_id
  WHERE mine.user_id = auth.uid()
    AND auth.uid() IS NOT NULL
    AND other_user_id IS NOT NULL
    AND auth.uid() <> other_user_id
    AND NOT private.users_are_blocked(auth.uid(), other_user_id)
  ORDER BY s.name;
$$;

CREATE OR REPLACE FUNCTION public.get_public_channel_messages(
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
  v_limit integer;
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT private.preview_guest_can_view_channel(p_channel_id) THEN
    RETURN '[]'::jsonb;
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);

  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at ASC), '[]'::jsonb)
  INTO v_rows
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
      jsonb_build_object(
        'id', p.id,
        'username', COALESCE(p.username, 'Unknown'),
        'avatar_url', p.avatar_url,
        'status', COALESCE(p.status, 'offline')
      ) AS profiles
    FROM public.messages m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    WHERE m.channel_id = p_channel_id
      AND m.thread_id IS NULL
      AND NOT private.viewer_hides_author(m.user_id)
      AND (p_before IS NULL OR m.created_at < p_before)
    ORDER BY m.created_at DESC
    LIMIT v_limit
  ) r;

  RETURN v_rows;
END;
$$;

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

  IF NOT private.has_channel_permission_for(v_uid, p_channel_id, 'READ_MESSAGE_HISTORY') THEN
    RETURN jsonb_build_object('messages', '[]'::jsonb, 'reactions', '[]'::jsonb);
  END IF;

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
        WHEN parent.id IS NULL OR private.viewer_hides_author(parent.user_id) THEN NULL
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
        AND NOT private.viewer_hides_author(m2.user_id)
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

DROP POLICY IF EXISTS "Members can view reactions" ON public.message_reactions;
CREATE POLICY "Members can view reactions"
ON public.message_reactions
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = message_reactions.message_id
      AND private.can_access_channel(m.channel_id)
  )
  AND NOT private.viewer_hides_author(user_id)
);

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
  )
  AND NOT private.viewer_hides_author(user_id)
);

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
  )
  AND NOT private.viewer_hides_author(user_id)
);

CREATE OR REPLACE FUNCTION public.enforce_voice_state_timeout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
  v_until timestamptz;
BEGIN
  SELECT c.server_id INTO v_server
  FROM public.channels c
  WHERE c.id = NEW.channel_id;

  IF v_server IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server AND s.owner_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  IF private.has_server_permission_for(v_server, NEW.user_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  SELECT sm.timed_out_until INTO v_until
  FROM public.server_members sm
  WHERE sm.server_id = v_server AND sm.user_id = NEW.user_id;

  IF v_until IS NOT NULL AND v_until > now() THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_voice_state_timeout ON public.voice_states;
CREATE TRIGGER trg_enforce_voice_state_timeout
BEFORE INSERT OR UPDATE ON public.voice_states
FOR EACH ROW
EXECUTE FUNCTION public.enforce_voice_state_timeout();

CREATE OR REPLACE FUNCTION public.clear_voice_on_timeout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.timed_out_until IS NOT NULL AND NEW.timed_out_until > now() THEN
    DELETE FROM public.voice_states
    WHERE user_id = NEW.user_id
      AND server_id = NEW.server_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clear_voice_on_timeout ON public.server_members;
CREATE TRIGGER trg_clear_voice_on_timeout
AFTER UPDATE OF timed_out_until ON public.server_members
FOR EACH ROW
EXECUTE FUNCTION public.clear_voice_on_timeout();
