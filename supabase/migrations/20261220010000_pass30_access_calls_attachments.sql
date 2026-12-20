-- Pass 30: close attachment mention leaks, freeze DM forwards, bind bans and
-- timeouts, stop group-owner wipes, redact stale presence, and restore call
-- inbox delivery after the live-session write gate.

-- 1) Attachment mentions must be the stored URL path, not a substring in a name.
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
  IF p_url IS NULL OR length(p_url) = 0 THEN
    RETURN NULL;
  END IF;
  IF position(marker IN p_url) > 0 THEN
    idx := position(marker IN p_url);
    raw := substr(p_url, idx + length(marker));
    raw := split_part(raw, '?', 1);
    raw := split_part(raw, '#', 1);
    RETURN NULLIF(raw, '');
  END IF;
  -- Bare object paths written by older clients.
  IF p_url ~ '^(c|d)/[0-9a-f-]{36}/[0-9a-f-]{36}/.+'
     OR p_url ~ '^[0-9a-f-]{36}/[^/]+$' THEN
    RETURN split_part(split_part(p_url, '?', 1), '#', 1);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.url_matches_attachment_path(p_url text, p_path text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT p_path IS NOT NULL
    AND length(p_path) > 0
    AND (
      p_url = p_path
      OR private.attachment_storage_path(p_url) = p_path
    );
$$;

CREATE OR REPLACE FUNCTION private.attachment_mentions(haystack text, path text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  parsed jsonb;
  item jsonb;
BEGIN
  IF haystack IS NULL OR path IS NULL OR path = '' THEN
    RETURN false;
  END IF;
  IF private.url_matches_attachment_path(haystack, path) THEN
    RETURN true;
  END IF;
  BEGIN
    parsed := haystack::jsonb;
  EXCEPTION WHEN others THEN
    RETURN false;
  END;
  IF jsonb_typeof(parsed) = 'array' THEN
    FOR item IN SELECT value FROM jsonb_array_elements(parsed)
    LOOP
      IF private.url_matches_attachment_path(item ->> 'url', path) THEN
        RETURN true;
      END IF;
    END LOOP;
    RETURN false;
  END IF;
  IF jsonb_typeof(parsed) = 'object' THEN
    RETURN private.url_matches_attachment_path(parsed ->> 'url', path);
  END IF;
  RETURN false;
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
  -- Only message-attachments objects may be stored. External URLs skip every
  -- scope, block, and forward check and load in the recipient's browser.
  IF path IS NULL THEN
    RETURN false;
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
  ELSE
    channel_id := NULL;
    conversation_id := NEW.conversation_id;
  END IF;
  is_forward := NEW.forwarded_from IS NOT NULL;

  IF NEW.attachments IS NOT NULL AND jsonb_typeof(NEW.attachments) <> 'array' THEN
    RAISE EXCEPTION 'Attachments must be a list';
  END IF;
  IF NEW.attachments IS NOT NULL AND jsonb_array_length(NEW.attachments) > 8 THEN
    RAISE EXCEPTION 'Too many attachments';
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
$$;

-- 2) DM forwards are immutable, same as channel forwards.
CREATE OR REPLACE FUNCTION public.enforce_dm_message_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot move or backdate a DM message';
  END IF;

  IF NEW.forwarded_from IS DISTINCT FROM OLD.forwarded_from THEN
    RAISE EXCEPTION 'Cannot change forward metadata';
  END IF;

  IF OLD.forwarded_from IS NOT NULL
     AND (
       NEW.content IS DISTINCT FROM OLD.content
       OR NEW.attachments IS DISTINCT FROM OLD.attachments
       OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
       OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
     ) THEN
    RAISE EXCEPTION 'Forwarded messages cannot be edited';
  END IF;

  IF NEW.reply_to_id IS NULL AND OLD.reply_to_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.dm_messages m WHERE m.id = OLD.reply_to_id)
     AND NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.is_system IS NOT DISTINCT FROM OLD.is_system
     AND NEW.pinned IS NOT DISTINCT FROM OLD.pinned
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from THEN
    RETURN NEW;
  END IF;

  IF NEW.is_system IS DISTINCT FROM OLD.is_system AND COALESCE(NEW.is_system, false) THEN
    IF current_setting('app.system_message', true) IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Cannot forge system DM messages';
    END IF;
  END IF;
  IF COALESCE(OLD.is_system, false)
     AND current_setting('app.system_message', true) IS DISTINCT FROM '1'
     AND (
       NEW.content IS DISTINCT FROM OLD.content
       OR NEW.attachments IS DISTINCT FROM OLD.attachments
       OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
       OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
       OR NEW.is_system IS DISTINCT FROM OLD.is_system
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     ) THEN
    RAISE EXCEPTION 'System DM messages are immutable';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_dm_participant(NEW.conversation_id) THEN
    RAISE EXCEPTION 'Not a DM participant';
  END IF;
  IF NEW.content IS NOT NULL AND char_length(NEW.content) > 4000 THEN
    RAISE EXCEPTION 'Message is too long';
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type THEN
    NEW.edited_at := now();
  ELSE
    NEW.edited_at := OLD.edited_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_dm_pin_only_for_others()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.forwarded_from IS DISTINCT FROM OLD.forwarded_from THEN
    RAISE EXCEPTION 'Cannot change forward metadata';
  END IF;

  IF NEW.reply_to_id IS NULL AND OLD.reply_to_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.dm_messages m WHERE m.id = OLD.reply_to_id)
     AND NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.is_system IS NOT DISTINCT FROM OLD.is_system
     AND NEW.pinned IS NOT DISTINCT FROM OLD.pinned
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from THEN
    RETURN NEW;
  END IF;

  IF (SELECT auth.uid()) IS NOT DISTINCT FROM OLD.user_id THEN
    RETURN NEW;
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
     OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     OR NEW.is_system IS DISTINCT FROM OLD.is_system
     OR NEW.forwarded_from IS DISTINCT FROM OLD.forwarded_from THEN
    RAISE EXCEPTION 'Only the author can edit a DM message';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_message_insert_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_owner boolean := false;
BEGIN
  NEW.created_at := now();
  NEW.edited_at := NULL;

  IF NEW.content IS NOT NULL AND char_length(NEW.content) > 4000 THEN
    RAISE EXCEPTION 'Message is too long';
  END IF;

  IF COALESCE(NEW.pinned, false) THEN
    IF TG_TABLE_NAME = 'dm_messages' THEN
      NEW.pinned := false;
    ELSE
      SELECT EXISTS (
        SELECT 1
        FROM public.channels c
        JOIN public.servers s ON s.id = c.server_id
        WHERE c.id = NEW.channel_id AND s.owner_id = v_uid
      ) INTO v_owner;

      IF v_uid IS NULL
         OR (
           NOT v_owner
           AND NOT private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES')
         ) THEN
        RAISE EXCEPTION 'Missing permission to pin messages';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Channel content edits already go through the author trigger. Cap length there too.
CREATE OR REPLACE FUNCTION public.enforce_message_content_author_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NEW.reply_to_id IS NULL AND OLD.reply_to_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.id = OLD.reply_to_id)
     AND NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.poll IS NOT DISTINCT FROM OLD.poll
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from
     AND NEW.pinned IS NOT DISTINCT FROM OLD.pinned
     AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at
     AND NEW.is_system IS NOT DISTINCT FROM OLD.is_system THEN
    RETURN NEW;
  END IF;

  IF NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.poll IS NOT DISTINCT FROM OLD.poll
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from
     AND NEW.reply_to_id IS NOT DISTINCT FROM OLD.reply_to_id THEN
    NEW.edited_at := OLD.edited_at;
    RETURN NEW;
  END IF;

  IF OLD.forwarded_from IS NOT NULL OR COALESCE(OLD.is_system, false) THEN
    RAISE EXCEPTION 'Forwarded and system messages cannot be edited';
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
  IF NEW.content IS NOT NULL AND char_length(NEW.content) > 4000 THEN
    RAISE EXCEPTION 'Message is too long';
  END IF;

  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type THEN
    NEW.edited_at := now();
  ELSE
    NEW.edited_at := OLD.edited_at;
  END IF;

  RETURN NEW;
END;
$$;

-- 3) Timed-out authors cannot delete files still attached to channel messages.
DROP POLICY IF EXISTS message_attachments_delete_own ON storage.objects;
CREATE POLICY message_attachments_delete_own
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = ANY (ARRAY['c'::text, 'd'::text])
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND (
        (storage.foldername(name))[1] = 'd'
        OR NOT private.member_is_timed_out(
          (
            SELECT c.server_id
            FROM public.channels c
            WHERE c.id = ((storage.foldername(name))[2])::uuid
          ),
          (SELECT auth.uid())
        )
      )
    )
  )
);

-- 4) Expired ban inserts must not kick or purge. Reactivating a ban rechecks rank.
CREATE OR REPLACE FUNCTION public.enforce_ban_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos integer;
  v_target_pos integer;
  v_reactivating boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.expires_at IS NOT NULL AND NEW.expires_at <= now() THEN
    RAISE EXCEPTION 'Ban expiry must be in the future';
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.banned_by IS NULL
     AND OLD.banned_by IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.banned_by) THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    IF TG_OP = 'UPDATE' AND OLD.banned_by IS NOT NULL THEN
      NEW.banned_by := OLD.banned_by;
    ELSIF NEW.banned_by IS NULL THEN
      NEW.banned_by := v_uid;
    END IF;
    RETURN NEW;
  END IF;

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot ban members';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot ban the server owner';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'BAN_MEMBERS')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Ban Members permission';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_reactivating :=
      (OLD.expires_at IS NOT NULL AND OLD.expires_at <= now())
      AND (NEW.expires_at IS NULL OR NEW.expires_at > now());
    IF NOT v_reactivating THEN
      PERFORM private.assert_can_modify_ban(NEW.server_id, OLD.banned_by, 'update');
      NEW.banned_by := COALESCE(OLD.banned_by, v_uid);
      RETURN NEW;
    END IF;
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot ban a member at or above your highest role';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.banned_by := COALESCE(OLD.banned_by, v_uid);
  ELSE
    NEW.banned_by := v_uid;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_server_ban_effects ON public.server_bans;
CREATE TRIGGER trg_apply_server_ban_effects
AFTER INSERT ON public.server_bans
FOR EACH ROW
WHEN (NEW.expires_at IS NULL OR NEW.expires_at > now())
EXECUTE FUNCTION public.apply_server_ban_effects();

-- 5) Group owners may delete only an unused conversation.
DROP POLICY IF EXISTS "Owners can delete own group conversations" ON public.dm_conversations;
CREATE POLICY "Owners can delete own group conversations"
ON public.dm_conversations
FOR DELETE
TO authenticated
USING (
  owner_id = (SELECT auth.uid())
  AND COALESCE(is_group, false) = true
  AND NOT EXISTS (
    SELECT 1
    FROM public.dm_participants p
    WHERE p.conversation_id = dm_conversations.id
      AND p.user_id IS DISTINCT FROM (SELECT auth.uid())
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.dm_messages m
    WHERE m.conversation_id = dm_conversations.id
  )
);

-- 6) Stale heartbeats are offline for other viewers, including activity.
CREATE OR REPLACE FUNCTION public.get_profile_presence(p_user_ids uuid[])
RETURNS TABLE (
  id uuid,
  status text,
  status_text text,
  last_seen_at timestamptz,
  manual_status text,
  manual_status_expires_at timestamptz,
  status_text_expires_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p.id,
    CASE
      WHEN p.id = auth.uid() THEN p.status
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        OR p.last_seen_at IS NULL
        OR p.last_seen_at <= now() - interval '2 minutes'
        THEN 'offline'
      ELSE p.status
    END AS status,
    CASE
      WHEN p.id = auth.uid() THEN p.status_text
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        OR p.last_seen_at IS NULL
        OR p.last_seen_at <= now() - interval '2 minutes'
        THEN NULL
      ELSE p.status_text
    END AS status_text,
    CASE
      WHEN p.id = auth.uid() THEN p.last_seen_at
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        OR p.last_seen_at IS NULL
        OR p.last_seen_at <= now() - interval '2 minutes'
        THEN NULL
      ELSE p.last_seen_at
    END AS last_seen_at,
    CASE
      WHEN p.id = auth.uid() THEN p.manual_status
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        OR p.last_seen_at IS NULL
        OR p.last_seen_at <= now() - interval '2 minutes'
        THEN NULL
      ELSE p.manual_status
    END AS manual_status,
    CASE
      WHEN p.id = auth.uid() THEN p.manual_status_expires_at
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        OR p.last_seen_at IS NULL
        OR p.last_seen_at <= now() - interval '2 minutes'
        THEN NULL
      ELSE p.manual_status_expires_at
    END AS manual_status_expires_at,
    CASE
      WHEN p.id = auth.uid() THEN p.status_text_expires_at
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        OR p.last_seen_at IS NULL
        OR p.last_seen_at <= now() - interval '2 minutes'
        THEN NULL
      ELSE p.status_text_expires_at
    END AS status_text_expires_at
  FROM public.profiles p
  WHERE auth.uid() IS NOT NULL
    AND p.id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]));
$$;

CREATE OR REPLACE FUNCTION public.get_user_activities(p_user_ids uuid[])
RETURNS TABLE (
  user_id uuid,
  activity_type text,
  context_id text,
  context_name text,
  context_extra text,
  is_public_context boolean,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    a.user_id,
    a.activity_type,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_id
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_id
    END AS context_id,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_name
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_name
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN
          CASE
            WHEN a.context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND NOT private.has_channel_permission_for(
                auth.uid(),
                a.context_extra::uuid,
                'VIEW_CHANNEL'
              )
              AND NOT (
                COALESCE(s.is_public, false)
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.server_members sm
                  WHERE sm.user_id = auth.uid()
                    AND sm.server_id = s.id
                )
                AND NOT private.channel_hidden_from_everyone(a.context_extra::uuid)
              )
            THEN COALESCE(s.name, a.context_name)
            ELSE a.context_name
          END
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_name
    END AS context_name,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_extra
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_extra
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN
          CASE
            WHEN a.context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND NOT private.has_channel_permission_for(
                auth.uid(),
                a.context_extra::uuid,
                'VIEW_CHANNEL'
              )
              AND NOT (
                COALESCE(s.is_public, false)
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.server_members sm
                  WHERE sm.user_id = auth.uid()
                    AND sm.server_id = s.id
                )
                AND NOT private.channel_hidden_from_everyone(a.context_extra::uuid)
              )
            THEN NULL
            ELSE a.context_extra
          END
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_extra
    END AS context_extra,
    COALESCE(s.is_public, a.is_public_context) AS is_public_context,
    a.updated_at
  FROM public.user_activity a
  JOIN public.profiles p ON p.id = a.user_id
  LEFT JOIN public.servers s
    ON a.activity_type IN ('server', 'voice')
   AND s.id::text = a.context_id
  WHERE auth.uid() IS NOT NULL
    AND a.user_id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]))
    AND (
      a.user_id = auth.uid()
      OR (
        COALESCE(p.status, 'offline') <> 'offline'
        AND COALESCE(p.manual_status, '') <> 'offline'
        AND p.last_seen_at IS NOT NULL
        AND p.last_seen_at > now() - interval '2 minutes'
        AND EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND (
              (f.user_id = auth.uid() AND f.friend_id = a.user_id)
              OR (f.friend_id = auth.uid() AND f.user_id = a.user_id)
            )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.ignored_users iu
          WHERE (iu.ignorer_id = auth.uid() AND iu.ignored_id = a.user_id)
             OR (iu.ignorer_id = a.user_id AND iu.ignored_id = auth.uid())
        )
        AND NOT private.users_are_blocked(auth.uid(), a.user_id)
      )
    );
$$;

-- 7) Usernames are unique regardless of case, so password reset cannot bind the wrong account.
CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_key
  ON public.profiles (lower(username));

CREATE OR REPLACE FUNCTION public.submit_password_reset_request(p_identifier text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_raw text := trim(coalesce(p_identifier, ''));
  v_user_id uuid;
  v_matches integer;
BEGIN
  IF v_raw = '' OR char_length(v_raw) > 320 THEN
    RETURN;
  END IF;

  IF position('@' in v_raw) > 0 THEN
    SELECT u.id
    INTO v_user_id
    FROM auth.users u
    WHERE lower(u.email) = lower(v_raw)
    LIMIT 1;
  END IF;

  IF v_user_id IS NULL THEN
    SELECT count(*)::integer
    INTO v_matches
    FROM public.profiles p
    WHERE lower(p.username) = lower(v_raw);
    IF v_matches <> 1 THEN
      RETURN;
    END IF;
    SELECT p.id
    INTO v_user_id
    FROM public.profiles p
    WHERE lower(p.username) = lower(v_raw);
  END IF;

  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  BEGIN
    INSERT INTO public.password_reset_requests (user_id, identifier, status)
    VALUES (v_user_id, left(v_raw, 320), 'open');
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;
END;
$$;

-- 8) Server icons, emoji, and stickers must point at this server's storage objects.
CREATE OR REPLACE FUNCTION private.server_asset_url_allowed(
  p_url text,
  p_server_id uuid,
  p_bucket text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT
    p_url IS NULL
    OR (
      p_server_id IS NOT NULL
      AND p_bucket IN ('server-icons', 'server-emojis')
      AND p_url ~ (
        '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/(public|sign|authenticated)/'
        || p_bucket
        || '/'
        || p_server_id::text
        || '/[^[:space:]]+$'
      )
    );
$$;

CREATE OR REPLACE FUNCTION private.enforce_server_icon_url()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.icon_url IS NOT NULL
     AND NOT private.server_asset_url_allowed(NEW.icon_url, NEW.id, 'server-icons') THEN
    RAISE EXCEPTION 'Server icon must be an uploaded server image';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_server_icon_url ON public.servers;
CREATE TRIGGER trg_enforce_server_icon_url
BEFORE INSERT OR UPDATE OF icon_url ON public.servers
FOR EACH ROW
EXECUTE FUNCTION private.enforce_server_icon_url();

CREATE OR REPLACE FUNCTION private.enforce_server_emoji_url()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT private.server_asset_url_allowed(NEW.url, NEW.server_id, 'server-emojis') THEN
    RAISE EXCEPTION 'Custom emoji must be an uploaded server image';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_server_emoji_url ON public.server_emojis;
CREATE TRIGGER trg_enforce_server_emoji_url
BEFORE INSERT OR UPDATE OF url, server_id ON public.server_emojis
FOR EACH ROW
EXECUTE FUNCTION private.enforce_server_emoji_url();

DROP TRIGGER IF EXISTS trg_enforce_server_sticker_url ON public.server_stickers;
CREATE TRIGGER trg_enforce_server_sticker_url
BEFORE INSERT OR UPDATE OF url, server_id ON public.server_stickers
FOR EACH ROW
EXECUTE FUNCTION private.enforce_server_emoji_url();

-- 9) Public avatar URLs stay readable. Listing the bucket does not.
DROP POLICY IF EXISTS "Public read profile assets" ON storage.objects;
CREATE POLICY "Users read own profile assets"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'profile-assets'
  AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

-- 10) Call inbox writes: invites still need a live call. Cancel and hangup must
-- still deliver after the seat and session are gone.
CREATE OR REPLACE FUNCTION private.can_write_call_inbox(p_topic text, p_payload jsonb)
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
  v_kind text;
BEGIN
  IF v_uid IS NULL OR v_topic IS NULL THEN
    RETURN false;
  END IF;
  IF left(v_topic, 9) = 'realtime:' THEN
    v_topic := substr(v_topic, 10);
  END IF;
  IF v_topic NOT LIKE 'call-inbox:%' THEN
    RETURN false;
  END IF;
  v_id := private.realtime_topic_uuid(v_topic, 'call-inbox:');
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  IF v_id = v_uid THEN
    RETURN true;
  END IF;
  IF private.users_are_blocked(v_uid, v_id)
     OR private.users_are_ignored(v_uid, v_id)
     OR private.users_are_ignored(v_id, v_uid) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.dm_participants me
    JOIN public.dm_participants them
      ON them.conversation_id = me.conversation_id
     AND them.user_id = v_id
     AND COALESCE(them.hidden, false) = false
    WHERE me.user_id = v_uid
      AND COALESCE(me.hidden, false) = false
  ) THEN
    RETURN false;
  END IF;

  v_kind := COALESCE(p_payload ->> 'kind', p_payload -> 'payload' ->> 'kind');
  IF v_kind IN ('cancel', 'end', 'left', 'decline') THEN
    RETURN true;
  END IF;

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
END;
$$;

REVOKE ALL ON FUNCTION private.can_write_call_inbox(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_write_call_inbox(text, jsonb) TO authenticated;

DROP POLICY IF EXISTS "Authenticated users can send authorized broadcasts" ON realtime.messages;
CREATE POLICY "Authenticated users can send authorized broadcasts"
ON realtime.messages
FOR INSERT
TO authenticated
WITH CHECK (
  extension = ANY (ARRAY['broadcast'::text, 'presence'::text])
  AND NOT pending_google_email_link()
  AND (
    CASE
      WHEN COALESCE((SELECT realtime.topic()), '') LIKE '%call-inbox:%'
        OR COALESCE(topic, '') LIKE '%call-inbox:%'
      THEN private.can_write_call_inbox(
        COALESCE((SELECT realtime.topic()), topic),
        payload
      )
      ELSE private.can_use_realtime_topic((SELECT realtime.topic()), true)
    END
  )
);

-- Channel typing writes honor timeout. View alone is not enough to publish.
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
  v_server uuid;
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
    IF NOT private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL') THEN
      RETURN false;
    END IF;
    IF COALESCE(p_write, false) THEN
      SELECT c.server_id INTO v_server FROM public.channels c WHERE c.id = v_id;
      IF v_server IS NOT NULL AND private.member_is_timed_out(v_server, v_uid) THEN
        RETURN false;
      END IF;
    END IF;
    RETURN true;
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

-- 11) Typing rows are bound to the signed-in user. Broadcast payloads are not.
CREATE TABLE IF NOT EXISTS public.typing_states (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES public.dm_conversations(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT typing_states_one_scope CHECK (
    (channel_id IS NULL) <> (conversation_id IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS typing_states_channel_user
  ON public.typing_states (channel_id, user_id)
  WHERE channel_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS typing_states_dm_user
  ON public.typing_states (conversation_id, user_id)
  WHERE conversation_id IS NOT NULL;

ALTER TABLE public.typing_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS typing_states_select ON public.typing_states;
CREATE POLICY typing_states_select
ON public.typing_states
FOR SELECT
TO authenticated
USING (
  NOT pending_google_email_link()
  AND (
    (channel_id IS NOT NULL AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL'))
    OR (
      conversation_id IS NOT NULL
      AND public.is_dm_participant(conversation_id)
    )
  )
);

DROP POLICY IF EXISTS typing_states_write_own ON public.typing_states;
CREATE POLICY typing_states_write_own
ON public.typing_states
FOR ALL
TO authenticated
USING (user_id = (SELECT auth.uid()) AND NOT pending_google_email_link())
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND NOT pending_google_email_link()
  AND (
    (
      channel_id IS NOT NULL
      AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
      AND NOT private.member_is_timed_out(
        (SELECT c.server_id FROM public.channels c WHERE c.id = channel_id),
        (SELECT auth.uid())
      )
    )
    OR (
      conversation_id IS NOT NULL
      AND public.is_dm_participant(conversation_id)
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = conversation_id AND COALESCE(d.is_group, false)
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(conversation_id)
      )
    )
  )
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.typing_states TO authenticated;

ALTER TABLE public.typing_states REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'typing_states'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.typing_states;
  END IF;
END $$;
