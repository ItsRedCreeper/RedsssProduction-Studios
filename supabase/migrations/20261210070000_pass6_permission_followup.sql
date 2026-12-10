-- Pass 6 permission follow-up: timeout column lock, role permission subset,
-- timeout on reactions/polls/voice, AutoMod trigger, message/thread immutability,
-- scoped message-attachment storage.

-- ---------------------------------------------------------------------------
-- 1) timed_out_until cannot be cleared via nickname self-update
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_server_member_timeout_column()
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
  v_target_is_owner boolean;
BEGIN
  IF NEW.timed_out_until IS NOT DISTINCT FROM OLD.timed_out_until THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  -- Nobody may clear/set their own timeout via client update.
  IF NEW.user_id = v_uid THEN
    RAISE EXCEPTION 'Cannot modify your own timeout';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RETURN NEW;
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'TIMEOUT_MEMBERS')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Timeout Members permission';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) INTO v_target_is_owner;
  IF v_target_is_owner THEN
    RAISE EXCEPTION 'Cannot timeout the server owner';
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot timeout a member at or above your highest role';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_server_member_timeout_column ON public.server_members;
CREATE TRIGGER trg_enforce_server_member_timeout_column
BEFORE UPDATE ON public.server_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_server_member_timeout_column();

-- ---------------------------------------------------------------------------
-- 2) Role hierarchy: permission subset + target member below actor
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_role_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_role_id uuid;
  v_role_pos integer;
  v_is_default boolean;
  v_actor_pos integer;
  v_is_owner boolean;
  v_target_user uuid;
  v_target_pos integer;
  v_new_perms jsonb;
  v_key text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'roles' THEN
    v_server_id := COALESCE(NEW.server_id, OLD.server_id);
    v_role_id := COALESCE(NEW.id, OLD.id);
    v_role_pos := COALESCE(NEW.position, OLD.position);
    v_is_default := COALESCE(NEW.is_default, OLD.is_default, false);

    SELECT EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = v_server_id AND s.owner_id = v_uid
    ) INTO v_is_owner;

    IF v_is_owner THEN
      RETURN COALESCE(NEW, OLD);
    END IF;

    v_actor_pos := private.member_top_role_position(v_server_id, v_uid);
    IF v_role_pos IS NULL OR v_actor_pos <= v_role_pos THEN
      RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
    END IF;

    -- Cannot grant bits you do not have (including ADMINISTRATOR).
    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.permissions IS NOT NULL THEN
      IF private.has_server_permission_for(v_server_id, v_uid, 'ADMINISTRATOR') THEN
        RETURN NEW;
      END IF;
      v_new_perms := COALESCE(NEW.permissions, '{}'::jsonb);
      FOR v_key IN SELECT jsonb_object_keys(v_new_perms)
      LOOP
        IF COALESCE((v_new_perms ->> v_key)::boolean, false)
           AND NOT private.has_server_permission_for(v_server_id, v_uid, v_key)
        THEN
          RAISE EXCEPTION 'Cannot grant permission you do not have: %', v_key;
        END IF;
      END LOOP;
    END IF;

    RETURN COALESCE(NEW, OLD);
  END IF;

  -- member_roles
  v_server_id := COALESCE(NEW.server_id, OLD.server_id);
  v_role_id := COALESCE(NEW.role_id, OLD.role_id);
  v_target_user := COALESCE(NEW.user_id, OLD.user_id);

  SELECT r.position, COALESCE(r.is_default, false)
  INTO v_role_pos, v_is_default
  FROM public.roles r
  WHERE r.id = v_role_id AND r.server_id = v_server_id;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF v_target_user = v_uid THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    IF v_is_default AND TG_OP = 'INSERT' THEN
      RETURN NEW;
    END IF;
  END IF;

  v_actor_pos := private.member_top_role_position(v_server_id, v_uid);
  IF v_role_pos IS NULL OR v_actor_pos <= v_role_pos THEN
    RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
  END IF;

  -- Assigning/removing roles on others: target must sit below actor.
  IF v_target_user IS DISTINCT FROM v_uid THEN
    SELECT EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = v_server_id AND s.owner_id = v_target_user
    ) INTO v_is_owner;
    IF v_is_owner THEN
      RAISE EXCEPTION 'Cannot manage the server owner''s roles';
    END IF;
    v_target_pos := private.member_top_role_position(v_server_id, v_target_user);
    IF v_actor_pos <= v_target_pos THEN
      RAISE EXCEPTION 'Cannot manage roles for a member at or above your highest role';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3) Shared timeout helper + cover reactions / polls / voice
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.member_is_timed_out(
  p_server_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_until timestamptz;
BEGIN
  IF p_server_id IS NULL OR p_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = p_user_id
  ) THEN
    RETURN false;
  END IF;

  IF private.has_server_permission_for(p_server_id, p_user_id, 'ADMINISTRATOR') THEN
    RETURN false;
  END IF;

  SELECT sm.timed_out_until INTO v_until
  FROM public.server_members sm
  WHERE sm.server_id = p_server_id AND sm.user_id = p_user_id;

  RETURN v_until IS NOT NULL AND v_until > now();
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_reaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server_id uuid;
BEGIN
  SELECT c.server_id INTO v_server_id
  FROM public.messages m
  JOIN public.channels c ON c.id = m.channel_id
  WHERE m.id = NEW.message_id;

  IF v_server_id IS NOT NULL
     AND private.member_is_timed_out(v_server_id, NEW.user_id) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_reaction ON public.message_reactions;
CREATE TRIGGER trg_enforce_timeout_on_reaction
BEFORE INSERT ON public.message_reactions
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_reaction();

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_poll_vote()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server_id uuid;
BEGIN
  SELECT c.server_id INTO v_server_id
  FROM public.messages m
  JOIN public.channels c ON c.id = m.channel_id
  WHERE m.id = NEW.message_id;

  IF v_server_id IS NOT NULL
     AND private.member_is_timed_out(v_server_id, NEW.user_id) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_poll_vote ON public.poll_votes;
CREATE TRIGGER trg_enforce_timeout_on_poll_vote
BEFORE INSERT ON public.poll_votes
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_poll_vote();

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_voice_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.server_id IS NOT NULL
     AND private.member_is_timed_out(NEW.server_id, NEW.user_id) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_voice_state ON public.voice_states;
CREATE TRIGGER trg_enforce_timeout_on_voice_state
BEFORE INSERT OR UPDATE ON public.voice_states
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_voice_state();

-- ---------------------------------------------------------------------------
-- 4) AutoMod keyword block on the server
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_automod_on_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server_id uuid;
  v_content text;
  v_keyword text;
BEGIN
  IF NEW.channel_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = NEW.channel_id;

  IF v_server_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  IF private.has_server_permission_for(v_server_id, NEW.user_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  v_content := lower(COALESCE(NEW.content, ''));
  IF NEW.poll IS NOT NULL THEN
    v_content := v_content || ' ' || lower(COALESCE(NEW.poll::text, ''));
  END IF;

  IF v_content = '' THEN
    RETURN NEW;
  END IF;

  SELECT kw INTO v_keyword
  FROM public.server_automod_rules r
  CROSS JOIN LATERAL unnest(COALESCE(r.keywords, ARRAY[]::text[])) AS kw
  WHERE r.server_id = v_server_id
    AND r.enabled = true
    AND r.action = 'block'
    AND length(trim(kw)) > 0
    AND position(lower(trim(kw)) IN v_content) > 0
  LIMIT 1;

  IF v_keyword IS NOT NULL THEN
    RAISE EXCEPTION 'Message blocked by AutoMod (matched "%")', trim(v_keyword);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_automod_on_message ON public.messages;
CREATE TRIGGER trg_enforce_automod_on_message
BEFORE INSERT OR UPDATE OF content, poll ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_automod_on_message();

-- Allow MANAGE_SERVER to write automod rules (select stays closed).
DROP POLICY IF EXISTS "automod_write" ON public.server_automod_rules;
CREATE POLICY "automod_write"
ON public.server_automod_rules
FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = server_automod_rules.server_id
      AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'MANAGE_SERVER')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = server_automod_rules.server_id
      AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'MANAGE_SERVER')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
);

-- ---------------------------------------------------------------------------
-- 5) Messages: immutable channel_id / user_id / kind; thread must match channel
-- ---------------------------------------------------------------------------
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

  IF NEW.thread_id IS DISTINCT FROM OLD.thread_id
     AND NEW.thread_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.channel_threads t
      WHERE t.id = NEW.thread_id AND t.channel_id = NEW.channel_id
    ) THEN
      RAISE EXCEPTION 'Thread does not belong to this channel';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_immutable_fields ON public.messages;
CREATE TRIGGER trg_enforce_message_immutable_fields
BEFORE UPDATE ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_immutable_fields();

CREATE OR REPLACE FUNCTION public.enforce_message_thread_channel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.thread_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.channel_threads t
    WHERE t.id = NEW.thread_id AND t.channel_id = NEW.channel_id
  ) THEN
    RAISE EXCEPTION 'Thread does not belong to this channel';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_thread_channel ON public.messages;
CREATE TRIGGER trg_enforce_message_thread_channel
BEFORE INSERT ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_thread_channel();

-- ---------------------------------------------------------------------------
-- 6) Threads: channel membership + VIEW/SEND + matching server/channel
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
  AND (
    starter_message_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = channel_threads.starter_message_id
        AND m.channel_id = channel_threads.channel_id
    )
  )
);

DROP POLICY IF EXISTS "threads_update" ON public.channel_threads;
CREATE POLICY "threads_update"
ON public.channel_threads
FOR UPDATE
TO authenticated
USING (
  private.is_server_member(server_id)
  AND (
    creator_id = (SELECT auth.uid())
    OR private.has_server_permission(server_id, 'MANAGE_MESSAGES')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  )
)
WITH CHECK (
  private.is_server_member(server_id)
  AND EXISTS (
    SELECT 1 FROM public.channels c
    WHERE c.id = channel_threads.channel_id
      AND c.server_id = channel_threads.server_id
  )
  AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
  AND (
    creator_id = (SELECT auth.uid())
    OR private.has_server_permission(server_id, 'MANAGE_MESSAGES')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  )
);

CREATE OR REPLACE FUNCTION public.enforce_thread_channel_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.channel_id IS DISTINCT FROM OLD.channel_id
     OR NEW.server_id IS DISTINCT FROM OLD.server_id THEN
    RAISE EXCEPTION 'Cannot move a thread to another channel';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_thread_channel_immutable ON public.channel_threads;
CREATE TRIGGER trg_enforce_thread_channel_immutable
BEFORE UPDATE ON public.channel_threads
FOR EACH ROW
EXECUTE FUNCTION public.enforce_thread_channel_immutable();

-- ---------------------------------------------------------------------------
-- 7) Message attachments: stop bucket-wide list; scope new paths
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authenticated can read message attachments" ON storage.objects;
CREATE POLICY "message_attachments_read_scoped"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    -- Legacy / own folder: {userId}/...
    ((storage.foldername(name))[1] = (SELECT auth.uid())::text)
    -- Channel-scoped: c/{channelId}/{userId}/...
    OR (
      (storage.foldername(name))[1] = 'c'
      AND private.has_channel_permission(
        NULLIF((storage.foldername(name))[2], '')::uuid,
        'VIEW_CHANNEL'
      )
    )
    -- DM-scoped: d/{conversationId}/{userId}/...
    OR (
      (storage.foldername(name))[1] = 'd'
      AND public.is_dm_participant(
        NULLIF((storage.foldername(name))[2], '')::uuid
      )
    )
  )
);

DROP POLICY IF EXISTS "Authenticated can upload message attachments" ON storage.objects;
CREATE POLICY "message_attachments_upload_scoped"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'message-attachments'
  AND (
    (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
    )
    OR (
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

DROP POLICY IF EXISTS "Users can update own message attachments" ON storage.objects;
CREATE POLICY "message_attachments_update_own"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] IN ('c', 'd')
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
    )
  )
)
WITH CHECK (
  bucket_id = 'message-attachments'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] IN ('c', 'd')
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
    )
  )
);

DROP POLICY IF EXISTS "Users can delete own message attachments" ON storage.objects;
CREATE POLICY "message_attachments_delete_own"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] IN ('c', 'd')
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
    )
  )
);
