-- Pass 23: Fix user-delete and server-delete FK cascades, require live dm_call_sessions
-- on dm_call_participants INSERT, add 2-min replay window to mention/reply notify RPCs,
-- enforce 10-member group DM cap, protect comment rows in report_attachments_delete,
-- advisory-lock 1:1 ensure_dm_conversation, cap ban message purge & run on INSERT only,
-- and block timed-out members from changing nicknames or creating invites.

-- ---------------------------------------------------------------------------
-- 1) Allow service-role & server-delete FK cascades cleanly.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_thread_channel_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.channel_id IS DISTINCT FROM OLD.channel_id
     OR NEW.server_id IS DISTINCT FROM OLD.server_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot modify immutable thread fields';
  END IF;
  IF NEW.creator_id IS DISTINCT FROM OLD.creator_id THEN
    -- Allow FK ON DELETE SET NULL when the creator profile was deleted.
    IF NOT (
      NEW.creator_id IS NULL
      AND OLD.creator_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.creator_id)
    ) THEN
      RAISE EXCEPTION 'Cannot modify immutable thread fields';
    END IF;
  END IF;
  IF NEW.starter_message_id IS DISTINCT FROM OLD.starter_message_id THEN
    -- Allow FK ON DELETE SET NULL when the starter message was deleted.
    IF NOT (
      NEW.starter_message_id IS NULL
      AND OLD.starter_message_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.id = OLD.starter_message_id)
    ) THEN
      RAISE EXCEPTION 'Cannot repoint a thread starter message';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_kick_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos integer;
  v_target_pos integer;
BEGIN
  -- Service-role / dashboard user deletion or cascaded server deletion.
  IF v_uid IS NULL THEN
    RETURN OLD;
  END IF;

  IF OLD.user_id = v_uid THEN
    RETURN OLD;
  END IF;

  IF current_setting('app.ban_remove', true) = '1' THEN
    RETURN OLD;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = OLD.server_id) THEN
    RETURN OLD;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    DELETE FROM public.invites
    WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;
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

  DELETE FROM public.invites
  WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;

  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_ban_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos integer;
  v_target_pos integer;
BEGIN
  -- Service-role / dashboard user deletion (e.g. banned_by ON DELETE SET NULL).
  IF v_uid IS NULL THEN
    RETURN NEW;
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
$function$;

ALTER TABLE public.server_stickers
  DROP CONSTRAINT IF EXISTS server_stickers_created_by_fkey,
  ADD CONSTRAINT server_stickers_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION private.prevent_default_role_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
begin
  if old.is_default and exists (
    select 1 from public.servers s where s.id = old.server_id
  ) then
    raise exception 'Cannot delete the @everyone role';
  end if;
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_server_member_immutable_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.server_id IS DISTINCT FROM OLD.server_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.joined_at IS DISTINCT FROM OLD.joined_at THEN
    RAISE EXCEPTION 'Cannot move or reassign a membership row';
  END IF;

  IF NEW.role_id IS DISTINCT FROM OLD.role_id THEN
    -- Allow FK ON DELETE SET NULL when the referenced role was deleted (e.g. server delete).
    IF NEW.role_id IS NULL
       AND OLD.role_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.id = OLD.role_id) THEN
      RETURN NEW;
    END IF;
    -- Allow the join trigger to fill it once with this server's default role.
    IF OLD.role_id IS NULL
       AND NEW.role_id IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM public.roles r
         WHERE r.id = NEW.role_id
           AND r.server_id = NEW.server_id
           AND COALESCE(r.is_default, false)
       ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot change membership role_id; use member_roles';
  END IF;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2) Require a live dm_call_sessions row on dm_call_participants INSERT.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "dm_call_participants_insert" ON public.dm_call_participants;
CREATE POLICY "dm_call_participants_insert"
ON public.dm_call_participants
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.dm_call_sessions s
    WHERE s.conversation_id = dm_call_participants.conversation_id
  )
  AND EXISTS (
    SELECT 1 FROM public.dm_participants p
    WHERE p.conversation_id = dm_call_participants.conversation_id
      AND p.user_id = (SELECT auth.uid())
      AND COALESCE(p.hidden, false) = false
  )
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_call_participants.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT public.dm_conversation_peer_blocked_or_ignored(dm_call_participants.conversation_id)
  )
);

-- ---------------------------------------------------------------------------
-- 3) Prevent replaying mention/reply notifications on old messages (> 2 min).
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
AS $function$
DECLARE
  v_server_id uuid;
  v_server_name text;
  v_channel_name text;
  v_author text;
  v_thread_id uuid;
  v_stored text;
  v_msg_channel uuid;
  v_msg_author uuid;
  v_msg_created timestamptz;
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

  SELECT m.content, m.thread_id, m.channel_id, m.user_id, m.created_at
  INTO v_stored, v_thread_id, v_msg_channel, v_msg_author, v_msg_created
  FROM public.messages m
  WHERE m.id = p_message_id;

  IF v_stored IS NULL OR v_msg_author IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'message not found';
  END IF;
  IF v_msg_channel IS DISTINCT FROM p_channel_id THEN
    RAISE EXCEPTION 'channel mismatch';
  END IF;
  -- Reject replaying notifications on messages older than 2 minutes.
  IF v_msg_created IS NULL OR v_msg_created < now() - interval '2 minutes' THEN
    RETURN;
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
$function$;

CREATE OR REPLACE FUNCTION public.notify_message_reply(
  p_message_id uuid,
  p_author_id uuid,
  p_reply_to_id uuid,
  p_content text,
  p_channel_id uuid DEFAULT NULL::uuid,
  p_conversation_id uuid DEFAULT NULL::uuid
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
  v_msg_reply uuid;
  v_msg_created timestamptz;
  v_stored text;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF p_reply_to_id IS NULL THEN
    RETURN;
  END IF;

  IF p_channel_id IS NOT NULL THEN
    SELECT m.user_id, m.channel_id, m.content, m.thread_id, m.reply_to_id, m.created_at
    INTO v_target, v_msg_channel, v_stored, v_thread_id, v_msg_reply, v_msg_created
    FROM public.messages m
    WHERE m.id = p_message_id AND m.user_id = p_author_id;
    IF v_msg_channel IS DISTINCT FROM p_channel_id THEN
      RAISE EXCEPTION 'channel mismatch';
    END IF;
    IF v_msg_reply IS DISTINCT FROM p_reply_to_id
       OR v_msg_created IS NULL
       OR v_msg_created < now() - interval '2 minutes' THEN
      RETURN;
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
    SELECT m.user_id, m.conversation_id, m.content, m.reply_to_id, m.created_at
    INTO v_target, v_msg_convo, v_stored, v_msg_reply, v_msg_created
    FROM public.dm_messages m
    WHERE m.id = p_message_id AND m.user_id = p_author_id;
    IF v_msg_convo IS DISTINCT FROM p_conversation_id THEN
      RAISE EXCEPTION 'conversation mismatch';
    END IF;
    IF v_msg_reply IS DISTINCT FROM p_reply_to_id
       OR v_msg_created IS NULL
       OR v_msg_created < now() - interval '2 minutes' THEN
      RETURN;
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
-- 4) Enforce 10-member cap on group DMs server-side.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.dm_participants_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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

  IF v_is_group AND v_count >= 10 THEN
    RAISE EXCEPTION 'Group DMs are limited to 10 members';
  END IF;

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
$function$;

-- ---------------------------------------------------------------------------
-- 5) report_attachments_delete: report author cannot delete comment rows.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "report_attachments_delete" ON public.report_attachments;
CREATE POLICY "report_attachments_delete"
ON public.report_attachments
FOR DELETE
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR public.is_reports_owner()
  OR (
    comment_id IS NULL
    AND EXISTS (
      SELECT 1 FROM public.reports r
      WHERE r.id = report_attachments.report_id
        AND r.user_id = (SELECT auth.uid())
    )
  )
);

-- ---------------------------------------------------------------------------
-- 6) Advisory-lock 1:1 ensure_dm_conversation to prevent duplicate rows.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.ensure_dm_conversation(a uuid, b uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  convo_id uuid;
  pair_key text;
BEGIN
  IF a IS NULL OR b IS NULL OR a = b THEN
    RAISE EXCEPTION 'invalid dm participants';
  END IF;

  IF public.are_users_blocked(a, b) THEN
    RAISE EXCEPTION 'cannot message blocked user';
  END IF;

  IF private.users_are_ignored(a, b) THEN
    RAISE EXCEPTION 'cannot message ignored user';
  END IF;

  pair_key := 'dm:' || least(a::text, b::text) || ':' || greatest(a::text, b::text);
  PERFORM pg_advisory_xact_lock(hashtextextended(pair_key, 0));

  SELECT p1.conversation_id INTO convo_id
  FROM public.dm_participants p1
  JOIN public.dm_participants p2
    ON p1.conversation_id = p2.conversation_id
  JOIN public.dm_conversations d ON d.id = p1.conversation_id
  WHERE p1.user_id = a AND p2.user_id = b
    AND COALESCE(d.is_group, false) = false
  LIMIT 1;

  IF convo_id IS NOT NULL THEN
    RETURN convo_id;
  END IF;

  PERFORM set_config('app.dm_bypass', '1', true);

  INSERT INTO public.dm_conversations DEFAULT VALUES
  RETURNING id INTO convo_id;

  INSERT INTO public.dm_participants (conversation_id, user_id)
  VALUES (convo_id, a), (convo_id, b);

  PERFORM set_config('app.dm_bypass', '0', true);
  RETURN convo_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 7) Cap ban delete_message_seconds at 7 days (604800s) and purge on INSERT only.
-- ---------------------------------------------------------------------------
UPDATE public.server_bans
SET delete_message_seconds = 604800
WHERE delete_message_seconds > 604800;

ALTER TABLE public.server_bans
  DROP CONSTRAINT IF EXISTS server_bans_delete_message_seconds_check,
  ADD CONSTRAINT server_bans_delete_message_seconds_check
    CHECK (delete_message_seconds >= 0 AND delete_message_seconds <= 604800);

CREATE OR REPLACE FUNCTION public.apply_server_ban_effects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' AND COALESCE(NEW.delete_message_seconds, 0) > 0 THEN
    DELETE FROM public.messages m
    USING public.channels c
    WHERE m.channel_id = c.id
      AND c.server_id = NEW.server_id
      AND m.user_id = NEW.user_id
      AND m.created_at >= now() - make_interval(secs => NEW.delete_message_seconds);
  END IF;

  DELETE FROM public.voice_states
  WHERE server_id = NEW.server_id AND user_id = NEW.user_id;

  DELETE FROM public.invites
  WHERE server_id = NEW.server_id AND creator_id = NEW.user_id;

  PERFORM set_config('app.ban_remove', '1', true);
  DELETE FROM public.server_members
  WHERE server_id = NEW.server_id AND user_id = NEW.user_id;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 8) Block timed-out members from creating invites/friend invites or changing nicks.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can create invites" ON public.invites;
CREATE POLICY "Members can create invites"
ON public.invites
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = creator_id
  AND private.has_server_permission(server_id, 'CREATE_INVITES')
  AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
);

DROP POLICY IF EXISTS "Members can create friend invites" ON public.server_friend_invites;
CREATE POLICY "Members can create friend invites"
ON public.server_friend_invites
FOR INSERT
TO authenticated
WITH CHECK (
  inviter_id = (SELECT auth.uid())
  AND private.is_server_member(server_id)
  AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_friend_invites.server_id
        AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      private.has_server_permission(server_id, 'CREATE_INVITES')
      AND EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = server_friend_invites.server_id
          AND COALESCE(s.invites_paused, false) = false
      )
    )
  )
  AND NOT private.users_are_blocked(inviter_id, invitee_id)
  AND NOT private.users_are_ignored(inviter_id, invitee_id)
  AND NOT private.users_are_ignored(invitee_id, inviter_id)
  AND EXISTS (
    SELECT 1 FROM public.friends f
    WHERE f.status = 'accepted'
      AND (
        (f.user_id = server_friend_invites.inviter_id AND f.friend_id = server_friend_invites.invitee_id)
        OR (f.user_id = server_friend_invites.invitee_id AND f.friend_id = server_friend_invites.inviter_id)
      )
  )
);

CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos int;
  v_target_pos int;
BEGIN
  IF NEW.nickname IS NOT DISTINCT FROM OLD.nickname THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RETURN NEW;
  END IF;

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Cannot change nickname while timed out';
  END IF;

  IF NEW.user_id = v_uid THEN
    IF private.has_server_permission(NEW.server_id, 'CHANGE_NICKNAME')
       OR private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
       OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Missing Change Nickname permission';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Manage Nicknames permission';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot change the server owner''s nickname';
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot change nickname of a member at or above your highest role';
  END IF;

  RETURN NEW;
END;
$function$;
