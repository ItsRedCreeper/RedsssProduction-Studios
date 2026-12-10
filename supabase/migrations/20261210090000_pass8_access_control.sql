-- Pass 8: VIEW_CHANNEL gates actions, freeze channel server_id, category sync
-- materialize, DM message immutability, mention/reply RPC hardening, expired
-- bans, created_at freeze, role overwrite deny/allow phases, emoji SELECT,
-- report attachments, ownership transfer, ignore blocks friend requests.

-- ---------------------------------------------------------------------------
-- 1) has_channel_permission_for: VIEW_CHANNEL required; role deny then allow
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.has_channel_permission_for(
  p_user_id uuid,
  p_channel_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_server_id uuid;
  v_overrides jsonb;
  base boolean;
  result boolean;
  view_result boolean;
  ov boolean;
  role_id uuid;
  any_role_deny boolean := false;
  any_role_allow boolean := false;
  any_view_deny boolean := false;
  any_view_allow boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    c.server_id,
    CASE
      WHEN COALESCE(c.permissions_synced, false)
        AND c.category_id IS NOT NULL
      THEN COALESCE(cat.permission_overrides, '{}'::jsonb)
      ELSE COALESCE(c.permission_overrides, '{}'::jsonb)
    END
  INTO v_server_id, v_overrides
  FROM public.channels c
  LEFT JOIN public.channel_categories cat ON cat.id = c.category_id
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = p_user_id
  ) THEN
    RETURN true;
  END IF;

  IF NOT private.is_server_member_for(v_server_id, p_user_id) THEN
    RETURN false;
  END IF;

  IF private.has_server_permission_for(v_server_id, p_user_id, 'ADMINISTRATOR') THEN
    RETURN true;
  END IF;

  -- Resolve VIEW_CHANNEL (always needed to gate other actions).
  view_result := private.has_server_permission_for(v_server_id, p_user_id, 'VIEW_CHANNEL');
  ov := private.override_flag(v_overrides, '@everyone', 'VIEW_CHANNEL');
  IF ov IS NOT NULL THEN
    view_result := ov;
  END IF;
  FOR role_id IN
    SELECT mr.role_id
    FROM public.member_roles mr
    JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
    WHERE mr.server_id = v_server_id AND mr.user_id = p_user_id
    ORDER BY r.position ASC
  LOOP
    ov := private.override_flag(v_overrides, role_id::text, 'VIEW_CHANNEL');
    IF ov IS FALSE THEN any_view_deny := true; END IF;
    IF ov IS TRUE THEN any_view_allow := true; END IF;
  END LOOP;
  IF any_view_deny THEN view_result := false; END IF;
  IF any_view_allow THEN view_result := true; END IF;
  ov := private.override_flag(v_overrides, 'user:' || p_user_id::text, 'VIEW_CHANNEL');
  IF ov IS NOT NULL THEN
    view_result := ov;
  END IF;

  IF p_permission = 'VIEW_CHANNEL' THEN
    RETURN view_result;
  END IF;

  -- Without View Channel, no other channel action is allowed.
  IF NOT view_result THEN
    RETURN false;
  END IF;

  base := private.has_server_permission_for(v_server_id, p_user_id, p_permission);
  result := base;

  ov := private.override_flag(v_overrides, '@everyone', p_permission);
  IF ov IS NOT NULL THEN
    result := ov;
  END IF;

  FOR role_id IN
    SELECT mr.role_id
    FROM public.member_roles mr
    JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
    WHERE mr.server_id = v_server_id AND mr.user_id = p_user_id
    ORDER BY r.position ASC
  LOOP
    ov := private.override_flag(v_overrides, role_id::text, p_permission);
    IF ov IS FALSE THEN any_role_deny := true; END IF;
    IF ov IS TRUE THEN any_role_allow := true; END IF;
  END LOOP;
  IF any_role_deny THEN result := false; END IF;
  IF any_role_allow THEN result := true; END IF;

  ov := private.override_flag(v_overrides, 'user:' || p_user_id::text, p_permission);
  IF ov IS NOT NULL THEN
    result := ov;
  END IF;

  RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2) Freeze channels.server_id; materialize synced overrides when unlinking
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_channel_server_and_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cat_overrides jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.server_id IS DISTINCT FROM OLD.server_id THEN
      RAISE EXCEPTION 'Cannot move a channel to another server';
    END IF;

    -- Leaving a synced category (or turning sync off): copy category overrides
    -- onto the channel so private categories do not silently open.
    IF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NOT NULL
       AND (
         NEW.category_id IS DISTINCT FROM OLD.category_id
         OR COALESCE(NEW.permissions_synced, false) IS DISTINCT FROM true
       ) THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = OLD.category_id;
      IF v_cat_overrides IS NOT NULL THEN
        NEW.permission_overrides := v_cat_overrides;
        NEW.permissions_synced := false;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_channel_server_and_sync ON public.channels;
CREATE TRIGGER trg_enforce_channel_server_and_sync
BEFORE UPDATE ON public.channels
FOR EACH ROW
EXECUTE FUNCTION public.enforce_channel_server_and_sync();

CREATE OR REPLACE FUNCTION public.enforce_category_delete_materialize()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  UPDATE public.channels c
  SET
    permission_overrides = COALESCE(OLD.permission_overrides, '{}'::jsonb),
    permissions_synced = false
  WHERE c.category_id = OLD.id
    AND COALESCE(c.permissions_synced, false);
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_category_delete_materialize ON public.channel_categories;
CREATE TRIGGER trg_enforce_category_delete_materialize
BEFORE DELETE ON public.channel_categories
FOR EACH ROW
EXECUTE FUNCTION public.enforce_category_delete_materialize();

CREATE OR REPLACE FUNCTION public.enforce_category_server_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.server_id IS DISTINCT FROM OLD.server_id THEN
    RAISE EXCEPTION 'Cannot move a category to another server';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_category_server_immutable ON public.channel_categories;
CREATE TRIGGER trg_enforce_category_server_immutable
BEFORE UPDATE ON public.channel_categories
FOR EACH ROW
EXECUTE FUNCTION public.enforce_category_server_immutable();

-- ---------------------------------------------------------------------------
-- 3) DM messages: freeze keys; block system forge; require participant on update
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_dm_message_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot move or backdate a DM message';
  END IF;
  IF NEW.is_system IS DISTINCT FROM OLD.is_system AND COALESCE(NEW.is_system, false) THEN
    IF current_setting('app.system_message', true) IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Cannot forge system DM messages';
    END IF;
  END IF;
  IF NOT public.is_dm_participant(NEW.conversation_id) THEN
    RAISE EXCEPTION 'Not a DM participant';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_dm_message_immutable ON public.dm_messages;
CREATE TRIGGER trg_enforce_dm_message_immutable
BEFORE UPDATE ON public.dm_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_dm_message_immutable();

CREATE OR REPLACE FUNCTION public.enforce_dm_message_no_client_system()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF COALESCE(NEW.is_system, false)
     AND current_setting('app.system_message', true) IS DISTINCT FROM '1' THEN
    -- Missed-call lines are inserted by participants; allow only known prefixes.
    IF NEW.content IS NULL
       OR NEW.content NOT LIKE 'Missed %call%' THEN
      RAISE EXCEPTION 'Cannot forge system DM messages';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_dm_message_no_client_system ON public.dm_messages;
CREATE TRIGGER trg_enforce_dm_message_no_client_system
BEFORE INSERT ON public.dm_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_dm_message_no_client_system();

-- Freeze created_at on channel messages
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

-- ---------------------------------------------------------------------------
-- 4) Expired bans honored on invite join
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.join_server_via_invite(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  v_invite public.invites%ROWTYPE;
  v_server public.servers%ROWTYPE;
  v_already boolean;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_invite
  FROM public.invites i
  WHERE i.code = p_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invite not found';
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = v_invite.server_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Server not found';
  END IF;

  IF v_server.invites_paused THEN
    RAISE EXCEPTION 'Invites are paused for this server';
  END IF;

  IF v_invite.expires_at IS NOT NULL AND v_invite.expires_at < now() THEN
    RAISE EXCEPTION 'This invite has expired';
  END IF;

  IF v_invite.max_uses IS NOT NULL AND v_invite.uses >= v_invite.max_uses THEN
    RAISE EXCEPTION 'This invite has reached its use limit';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = v_server.id
      AND b.user_id = uid
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RAISE EXCEPTION 'You are banned from this server';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = v_server.id AND sm.user_id = uid
  ) INTO v_already;

  IF NOT v_already THEN
    INSERT INTO public.server_members (server_id, user_id)
    VALUES (v_server.id, uid);

    UPDATE public.invites
    SET uses = uses + 1
    WHERE id = v_invite.id
      AND (max_uses IS NULL OR uses < max_uses);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'This invite has reached its use limit';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'server_id', v_server.id,
    'channel_id', v_invite.channel_id,
    'already_member', v_already
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5) Mention / reply RPC hardening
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
AS $$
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
$$;

-- ---------------------------------------------------------------------------
-- 6) server_emojis SELECT membership-only
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authenticated can view server emojis" ON public.server_emojis;
CREATE POLICY "Members can view server emojis"
ON public.server_emojis
FOR SELECT
TO authenticated
USING (private.is_server_member(server_id));

-- ---------------------------------------------------------------------------
-- 7) report_attachments comment must belong to same report
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'report_attachments' AND cmd = 'INSERT'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.report_attachments', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "report_attachments_insert"
ON public.report_attachments
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = user_id
  AND (
    comment_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.report_comments c
      WHERE c.id = report_attachments.comment_id
        AND c.report_id = report_attachments.report_id
        AND c.user_id = (SELECT auth.uid())
    )
  )
);

-- ---------------------------------------------------------------------------
-- 8) Ownership transfer RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transfer_server_ownership(
  p_server_id uuid,
  p_new_owner_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_new_owner_id IS NULL OR p_new_owner_id = v_uid THEN
    RAISE EXCEPTION 'invalid new owner';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) THEN
    RAISE EXCEPTION 'only the owner can transfer ownership';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = p_server_id AND sm.user_id = p_new_owner_id
  ) THEN
    RAISE EXCEPTION 'new owner must be a server member';
  END IF;

  UPDATE public.servers
  SET owner_id = p_new_owner_id
  WHERE id = p_server_id AND owner_id = v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_server_ownership(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_server_ownership(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 9) Ignore blocks friend requests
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
  AND NOT EXISTS (
    SELECT 1 FROM public.ignored_users i
    WHERE (i.ignorer_id = user_id AND i.ignored_id = friend_id)
       OR (i.ignorer_id = friend_id AND i.ignored_id = user_id)
  )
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
  IF EXISTS (
    SELECT 1 FROM public.ignored_users i
    WHERE (i.ignorer_id = NEW.user_id AND i.ignored_id = NEW.friend_id)
       OR (i.ignorer_id = NEW.friend_id AND i.ignored_id = NEW.user_id)
  ) THEN
    RAISE EXCEPTION 'Cannot friend an ignored user';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 10) Timeout clears voice seat
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_timeout_clears_voice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.timed_out_until IS DISTINCT FROM OLD.timed_out_until
     AND NEW.timed_out_until IS NOT NULL
     AND NEW.timed_out_until > now() THEN
    DELETE FROM public.voice_states
    WHERE user_id = NEW.user_id AND server_id = NEW.server_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_timeout_clears_voice ON public.server_members;
CREATE TRIGGER trg_enforce_timeout_clears_voice
AFTER UPDATE OF timed_out_until ON public.server_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_clears_voice();
