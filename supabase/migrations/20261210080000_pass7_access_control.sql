-- Pass 7: freeze membership/DM keys, lock dangerous RPCs, friends pending-only,
-- activity privacy, kick/ban hierarchy, message/content guards, attachment legacy,
-- DM block on insert/select, cleanup voice wipe, profile_tags, poll votes.

-- ---------------------------------------------------------------------------
-- 1) Freeze server_members identity columns (incl. role_id badge bypass)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_server_member_immutable_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.server_id IS DISTINCT FROM OLD.server_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.joined_at IS DISTINCT FROM OLD.joined_at THEN
    RAISE EXCEPTION 'Cannot move or reassign a membership row';
  END IF;
  -- Display role_id is unused for real perms; freeze so clients cannot fake hierarchy.
  IF NEW.role_id IS DISTINCT FROM OLD.role_id THEN
    RAISE EXCEPTION 'Cannot change membership role_id; use member_roles';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_server_member_immutable_keys ON public.server_members;
CREATE TRIGGER trg_enforce_server_member_immutable_keys
BEFORE UPDATE ON public.server_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_server_member_immutable_keys();

-- ---------------------------------------------------------------------------
-- 2) Freeze dm_participants conversation_id / user_id
-- ---------------------------------------------------------------------------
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
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_dm_participant_immutable_keys ON public.dm_participants;
CREATE TRIGGER trg_enforce_dm_participant_immutable_keys
BEFORE UPDATE ON public.dm_participants
FOR EACH ROW
EXECUTE FUNCTION public.enforce_dm_participant_immutable_keys();

-- ---------------------------------------------------------------------------
-- 3) Friends INSERT must be pending
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can create friendships" ON public.friends;
CREATE POLICY "Users can create friendships"
ON public.friends
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = user_id
  AND status = 'pending'
  AND NOT are_users_blocked(user_id, friend_id)
);

CREATE OR REPLACE FUNCTION public.enforce_friends_insert_pending()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'Friend requests must be pending';
  END IF;
  IF NEW.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Cannot create friendship for another user';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_friends_insert_pending ON public.friends;
CREATE TRIGGER trg_enforce_friends_insert_pending
BEFORE INSERT ON public.friends
FOR EACH ROW
EXECUTE FUNCTION public.enforce_friends_insert_pending();

-- ---------------------------------------------------------------------------
-- 4) Dangerous RPCs: revoke anon/authenticated; harden create_notification
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.record_online_funding_contribution(uuid, numeric, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_online_funding_contribution(uuid, numeric, text, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_online_funding_contribution(uuid, numeric, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.resolve_auth_user_id_by_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_auth_user_id_by_email(text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_auth_user_id_by_email(text) TO service_role;

REVOKE ALL ON FUNCTION public.grant_funder_profile_tag(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grant_funder_profile_tag(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_funder_profile_tag(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_stale_voice_states(interval) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cleanup_stale_voice_states(interval) FROM anon;
GRANT EXECUTE ON FUNCTION public.cleanup_stale_voice_states(interval) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cleanup_stale_voice_states(
  max_age interval DEFAULT interval '60 seconds'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  removed integer;
BEGIN
  -- Ignore caller-supplied age — prevent wiping the whole roster.
  DELETE FROM public.voice_states
  WHERE updated_at < timezone('utc', now()) - interval '60 seconds';
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;

-- create_notification: revoke anon; require actor_id = caller when session present
REVOKE ALL ON FUNCTION public.create_notification(uuid, text, text, text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_notification(uuid, text, text, text, text, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.create_notification(uuid, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_notification(uuid, text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, text, text, text, text, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_notification(uuid, text, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_notification(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_body text DEFAULT NULL,
  p_link text DEFAULT NULL,
  p_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
  v_uid uuid := auth.uid();
  v_actor text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid target';
  END IF;

  -- Session callers cannot forge actor_id as someone else (stops anon/user spam).
  IF v_uid IS NOT NULL THEN
    v_actor := p_meta ->> 'actor_id';
    IF v_actor IS NOT NULL AND v_actor IS DISTINCT FROM v_uid::text THEN
      RAISE EXCEPTION 'notification actor mismatch';
    END IF;
    IF v_actor IS NULL THEN
      p_meta := jsonb_set(COALESCE(p_meta, '{}'::jsonb), '{actor_id}', to_jsonb(v_uid::text));
    END IF;
    IF p_user_id = v_uid THEN
      RAISE EXCEPTION 'cannot notify self via client';
    END IF;
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, link, meta)
  VALUES (
    p_user_id,
    COALESCE(p_type, 'generic'),
    COALESCE(p_title, ''),
    p_body,
    p_link,
    COALESCE(p_meta, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5) user_activity: not world-readable
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "user_activity_select_authenticated" ON public.user_activity;
CREATE POLICY "user_activity_select_self_or_friends"
ON public.user_activity
FOR SELECT
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.friends f
    WHERE f.status = 'accepted'
      AND (
        (f.user_id = (SELECT auth.uid()) AND f.friend_id = user_activity.user_id)
        OR (f.friend_id = (SELECT auth.uid()) AND f.user_id = user_activity.user_id)
      )
  )
);

-- ---------------------------------------------------------------------------
-- 6) Kick / ban hierarchy
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_kick_hierarchy()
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
BEGIN
  -- Self-leave is always allowed.
  IF OLD.user_id = v_uid THEN
    RETURN OLD;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    RETURN OLD;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = OLD.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot kick the server owner';
  END IF;

  IF NOT (
    private.has_server_permission(OLD.server_id, 'KICK_MEMBERS')
    OR private.has_server_permission(OLD.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Kick Members permission';
  END IF;

  v_actor_pos := private.member_top_role_position(OLD.server_id, v_uid);
  v_target_pos := private.member_top_role_position(OLD.server_id, OLD.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot kick a member at or above your highest role';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_kick_hierarchy ON public.server_members;
CREATE TRIGGER trg_enforce_kick_hierarchy
BEFORE DELETE ON public.server_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_kick_hierarchy();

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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    IF NEW.banned_by IS NULL THEN
      NEW.banned_by := v_uid;
    END IF;
    RETURN NEW;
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

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot ban a member at or above your highest role';
  END IF;

  NEW.banned_by := v_uid;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_ban_hierarchy ON public.server_bans;
CREATE TRIGGER trg_enforce_ban_hierarchy
BEFORE INSERT ON public.server_bans
FOR EACH ROW
EXECUTE FUNCTION public.enforce_ban_hierarchy();

-- ---------------------------------------------------------------------------
-- 7) Messages: author-only content edits; no client is_system; reply same channel
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_message_content_author_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_content_author_only ON public.messages;
CREATE TRIGGER trg_enforce_message_content_author_only
BEFORE UPDATE ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_content_author_only();

CREATE OR REPLACE FUNCTION public.enforce_message_no_client_system()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(NEW.is_system, false) THEN
    RETURN NEW;
  END IF;
  IF current_setting('app.system_message', true) = '1' THEN
    RETURN NEW;
  END IF;
  -- Pin notices: Manage Messages. (Missed-call lines use dm_messages, not here.)
  IF private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES')
     OR private.has_channel_permission(NEW.channel_id, 'ADMINISTRATOR')
     OR EXISTS (
       SELECT 1 FROM public.servers s
       JOIN public.channels c ON c.server_id = s.id
       WHERE c.id = NEW.channel_id AND s.owner_id = NEW.user_id
     ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Cannot forge system messages';
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_no_client_system ON public.messages;
CREATE TRIGGER trg_enforce_message_no_client_system
BEFORE INSERT ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_no_client_system();

CREATE OR REPLACE FUNCTION public.enforce_message_reply_same_channel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.reply_to_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.messages p
    WHERE p.id = NEW.reply_to_id AND p.channel_id = NEW.channel_id
  ) THEN
    RAISE EXCEPTION 'Reply must reference a message in the same channel';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_reply_same_channel ON public.messages;
CREATE TRIGGER trg_enforce_message_reply_same_channel
BEFORE INSERT OR UPDATE OF reply_to_id ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_reply_same_channel();

-- Attach Files required when attachments present
CREATE OR REPLACE FUNCTION public.enforce_message_attach_files()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF (
    (NEW.attachment_url IS NOT NULL AND length(NEW.attachment_url) > 0)
    OR (NEW.attachments IS NOT NULL AND NEW.attachments <> '[]'::jsonb AND NEW.attachments <> 'null'::jsonb)
  ) THEN
    IF NOT private.has_channel_permission(NEW.channel_id, 'ATTACH_FILES')
       AND NOT private.has_channel_permission(NEW.channel_id, 'ADMINISTRATOR') THEN
      -- Owners bypass via has_channel_permission_for owner short-circuit on channel helper... 
      -- has_channel_permission uses auth.uid(); NEW.user_id should match.
      IF NOT EXISTS (
        SELECT 1 FROM public.servers s
        JOIN public.channels c ON c.server_id = s.id
        WHERE c.id = NEW.channel_id AND s.owner_id = NEW.user_id
      ) THEN
        RAISE EXCEPTION 'Missing Attach Files permission';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_attach_files ON public.messages;
CREATE TRIGGER trg_enforce_message_attach_files
BEFORE INSERT OR UPDATE OF attachment_url, attachments ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_attach_files();

-- READ_MESSAGE_HISTORY on direct table SELECT (live window 60s without it)
DROP POLICY IF EXISTS "Members can view messages" ON public.messages;
CREATE POLICY "Members can view messages"
ON public.messages
FOR SELECT
TO authenticated
USING (
  private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
  AND (
    private.has_channel_permission(channel_id, 'READ_MESSAGE_HISTORY')
    OR created_at >= (now() - interval '60 seconds')
  )
);

-- Fix get_channel_messages reply join to same channel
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
        WHEN parent.id IS NULL THEN NULL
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
        AND (p_before IS NULL OR m2.created_at < p_before)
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
    WHERE rx.message_id = ANY (v_ids);
  END IF;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'reactions', v_reactions
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 8) DM insert guard: blocks; dm_messages SELECT hides blocked 1:1 / authors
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
  v_count integer;
BEGIN
  IF current_setting('app.dm_bypass', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT COALESCE(d.is_group, false)
  INTO v_is_group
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
    IF v_is_group THEN
      RETURN NEW;
    END IF;
    IF v_count = 1 THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot add members to a 1:1 DM';
  END IF;

  IF v_count = 0 THEN
    RETURN NEW;
  END IF;

  IF public.is_dm_participant(NEW.conversation_id) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cannot join this DM';
END;
$$;

DROP POLICY IF EXISTS "Participants can view dm messages" ON public.dm_messages;
CREATE POLICY "Participants can view dm messages"
ON public.dm_messages
FOR SELECT
TO authenticated
USING (
  is_dm_participant(conversation_id)
  AND CASE
    WHEN EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    ) THEN
      user_id = (SELECT auth.uid())
      OR NOT public.are_users_blocked((SELECT auth.uid()), user_id)
    ELSE
      NOT EXISTS (
        SELECT 1 FROM public.dm_participants other
        WHERE other.conversation_id = dm_messages.conversation_id
          AND other.user_id <> (SELECT auth.uid())
          AND public.are_users_blocked((SELECT auth.uid()), other.user_id)
      )
  END
);

-- ---------------------------------------------------------------------------
-- 9) Drop legacy open attachment upload path (uid-only)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "message_attachments_upload_scoped" ON storage.objects;
CREATE POLICY "message_attachments_upload_scoped"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'message-attachments'
  AND (
    (
      (storage.foldername(name))[1] = 'c'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(
        NULLIF((storage.foldername(name))[2], '')::uuid,
        'ATTACH_FILES'
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND public.is_dm_participant(
        NULLIF((storage.foldername(name))[2], '')::uuid
      )
    )
  )
);

-- ---------------------------------------------------------------------------
-- 10) profile_tags immutable from client
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_profile_tags_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.profile_tags IS NOT DISTINCT FROM OLD.profile_tags THEN
    RETURN NEW;
  END IF;
  IF current_setting('app.profile_tags_bypass', true) = '1' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Cannot change profile tags directly';
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_profile_tags_immutable ON public.profiles;
CREATE TRIGGER trg_enforce_profile_tags_immutable
BEFORE UPDATE OF profile_tags ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.enforce_profile_tags_immutable();

-- Ensure funder grant can still write tags
DO $$
DECLARE
  def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'grant_funder_profile_tag'
  LIMIT 1;
  IF def IS NOT NULL AND def NOT LIKE '%app.profile_tags_bypass%' THEN
    -- Wrap updates inside existing function by replacing body is heavy;
    -- instead set bypass in a small wrapper trigger path used by contribution.
    NULL;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.grant_funder_profile_tag(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;
  PERFORM set_config('app.profile_tags_bypass', '1', true);
  UPDATE public.profiles
  SET profile_tags = array_append(COALESCE(profile_tags, '{}'::text[]), 'funder')
  WHERE id = p_user_id
    AND NOT (COALESCE(profile_tags, '{}'::text[]) @> ARRAY['funder']::text[]);
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user_id
      AND COALESCE(profile_tags, '{}'::text[]) @> ARRAY['funder']::text[]
  );
END;
$$;
REVOKE ALL ON FUNCTION public.grant_funder_profile_tag(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grant_funder_profile_tag(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_funder_profile_tag(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 11) Channel overwrite subset (cannot grant bits you lack)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_channel_override_subset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_overrides jsonb;
  v_entry text;
  v_perm text;
  v_val text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  v_server_id := NEW.server_id;
  IF EXISTS (
    SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_uid
  ) THEN
    RETURN NEW;
  END IF;
  IF private.has_server_permission_for(v_server_id, v_uid, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'channels' THEN
    IF NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      RETURN NEW;
    END IF;
    v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);
  ELSE
    IF NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      RETURN NEW;
    END IF;
    v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);
  END IF;

  FOR v_entry IN SELECT jsonb_object_keys(v_overrides)
  LOOP
    FOR v_perm IN SELECT jsonb_object_keys(COALESCE(v_overrides -> v_entry, '{}'::jsonb))
    LOOP
      v_val := v_overrides -> v_entry ->> v_perm;
      IF lower(COALESCE(v_val, '')) IN ('true', 'allow', '1') THEN
        IF NOT private.has_server_permission_for(v_server_id, v_uid, v_perm) THEN
          RAISE EXCEPTION 'Cannot grant channel overwrite for %', v_perm;
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_channel_override_subset ON public.channels;
CREATE TRIGGER trg_enforce_channel_override_subset
BEFORE UPDATE OF permission_overrides ON public.channels
FOR EACH ROW
EXECUTE FUNCTION public.enforce_channel_override_subset();

DROP TRIGGER IF EXISTS trg_enforce_category_override_subset ON public.channel_categories;
CREATE TRIGGER trg_enforce_category_override_subset
BEFORE UPDATE OF permission_overrides ON public.channel_categories
FOR EACH ROW
EXECUTE FUNCTION public.enforce_channel_override_subset();

-- ---------------------------------------------------------------------------
-- 12) Poll vote option bounds + single-choice
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_poll_vote_bounds()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_poll jsonb;
  v_len integer;
  v_multi boolean;
BEGIN
  SELECT m.poll INTO v_poll
  FROM public.messages m
  WHERE m.id = NEW.message_id AND m.message_kind = 'poll';

  IF v_poll IS NULL THEN
    RAISE EXCEPTION 'Not a poll';
  END IF;

  v_len := jsonb_array_length(COALESCE(v_poll -> 'options', '[]'::jsonb));
  IF NEW.option_index < 0 OR NEW.option_index >= v_len THEN
    RAISE EXCEPTION 'Invalid poll option';
  END IF;

  IF COALESCE((v_poll ->> 'closed')::boolean, false) THEN
    RAISE EXCEPTION 'Poll is closed';
  END IF;

  v_multi := COALESCE((v_poll ->> 'allowMultiple')::boolean, false)
          OR COALESCE((v_poll ->> 'allow_multiple')::boolean, false);
  IF NOT v_multi THEN
    DELETE FROM public.poll_votes
    WHERE message_id = NEW.message_id
      AND user_id = NEW.user_id
      AND option_index IS DISTINCT FROM NEW.option_index;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_poll_vote_bounds ON public.poll_votes;
CREATE TRIGGER trg_enforce_poll_vote_bounds
BEFORE INSERT ON public.poll_votes
FOR EACH ROW
EXECUTE FUNCTION public.enforce_poll_vote_bounds();
