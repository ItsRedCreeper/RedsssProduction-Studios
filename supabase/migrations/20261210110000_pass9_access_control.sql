-- Pass 9: category visibility, manager writes, DM privacy, mentions, voice seats, pins.

-- 1) Categories: managers can manage; members only see categories with a viewable channel.
DROP POLICY IF EXISTS "Owners can manage categories" ON public.channel_categories;
CREATE POLICY "Manage categories with permission"
ON public.channel_categories
FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = channel_categories.server_id
      AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'MANAGE_CHANNELS')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = channel_categories.server_id
      AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'MANAGE_CHANNELS')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
);

DROP POLICY IF EXISTS "Members can view categories" ON public.channel_categories;
CREATE POLICY "Members can view categories"
ON public.channel_categories
FOR SELECT
TO authenticated
USING (
  private.is_server_member(server_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = channel_categories.server_id
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
    OR private.has_server_permission(server_id, 'MANAGE_CHANNELS')
    OR EXISTS (
      SELECT 1
      FROM public.channels c
      WHERE c.category_id = channel_categories.id
        AND private.has_channel_permission(c.id, 'VIEW_CHANNEL')
    )
  )
);

-- 2) Manage Server can edit overview fields. Invite pause stays owner-only.
DROP POLICY IF EXISTS "Managers can update servers" ON public.servers;
CREATE POLICY "Managers can update servers"
ON public.servers
FOR UPDATE
TO authenticated
USING (
  private.has_server_permission(id, 'MANAGE_SERVER')
  OR private.has_server_permission(id, 'ADMINISTRATOR')
)
WITH CHECK (
  private.has_server_permission(id, 'MANAGE_SERVER')
  OR private.has_server_permission(id, 'ADMINISTRATOR')
);

CREATE OR REPLACE FUNCTION public.enforce_invites_paused_owner_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.invites_paused IS DISTINCT FROM OLD.invites_paused
     AND (SELECT auth.uid()) IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Only the server owner can pause invites';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_invites_paused_owner_only ON public.servers;
CREATE TRIGGER trg_enforce_invites_paused_owner_only
BEFORE UPDATE OF invites_paused ON public.servers
FOR EACH ROW
EXECUTE FUNCTION public.enforce_invites_paused_owner_only();

-- 3) Friend decline/remove notifications require a real relationship.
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
  v_type text := COALESCE(p_type, 'generic');
  v_name text;
  v_avatar text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid target';
  END IF;

  IF v_uid IS NOT NULL THEN
    IF p_user_id = v_uid THEN
      RAISE EXCEPTION 'cannot notify self via client';
    END IF;
    IF private.users_are_blocked(v_uid, p_user_id) THEN
      RAISE EXCEPTION 'blocked';
    END IF;

    IF v_type = 'friend_request' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.user_id = v_uid AND f.friend_id = p_user_id AND f.status = 'pending'
      ) THEN
        RAISE EXCEPTION 'notification type not allowed';
      END IF;
    ELSIF v_type = 'friend_accepted' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.status = 'accepted'
          AND (
            (f.user_id = v_uid AND f.friend_id = p_user_id)
            OR (f.user_id = p_user_id AND f.friend_id = v_uid)
          )
      ) THEN
        RAISE EXCEPTION 'notification type not allowed';
      END IF;
    ELSIF v_type = 'friend_declined' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.status = 'pending'
          AND f.user_id = p_user_id
          AND f.friend_id = v_uid
      ) THEN
        RAISE EXCEPTION 'notification type not allowed';
      END IF;
    ELSIF v_type = 'friend_removed' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.status = 'accepted'
          AND (
            (f.user_id = v_uid AND f.friend_id = p_user_id)
            OR (f.user_id = p_user_id AND f.friend_id = v_uid)
          )
      ) THEN
        RAISE EXCEPTION 'notification type not allowed';
      END IF;
    ELSE
      RAISE EXCEPTION 'notification type not allowed';
    END IF;

    SELECT username, avatar_url INTO v_name, v_avatar
    FROM public.profiles WHERE id = v_uid;

    IF v_type = 'friend_request' THEN
      p_title := COALESCE(v_name, 'Someone') || ' sent you a friend request';
      p_link := '/messenger/channels/@me?friends=pending';
    ELSIF v_type = 'friend_accepted' THEN
      p_title := COALESCE(v_name, 'Someone') || ' accepted your friend request';
      p_link := '/messenger/channels/@me?friends=friends';
    ELSIF v_type = 'friend_declined' THEN
      p_title := COALESCE(v_name, 'Someone') || ' declined your friend request';
      p_link := '/messenger/channels/@me?friends=add';
    ELSE
      p_title := COALESCE(v_name, 'Someone') || ' removed you as a friend';
      p_link := '/messenger/channels/@me?friends=friends';
    END IF;
    p_body := NULL;
    p_meta := jsonb_build_object(
      'actor_id', v_uid,
      'actor_name', COALESCE(v_name, 'Someone'),
      'actor_avatar_url', v_avatar
    );
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, link, meta)
  VALUES (
    p_user_id,
    v_type,
    COALESCE(p_title, ''),
    p_body,
    p_link,
    COALESCE(p_meta, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- 4) @everyone / @here mentions notify members who can view the channel.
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
            AND n.meta ->> 'message_id' = p_message_id::text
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

-- 5) Group DMs stay writable when one participant is blocked. Hide ignored authors.
DROP POLICY IF EXISTS "Participants can send dm messages" ON public.dm_messages;
CREATE POLICY "Participants can send dm messages"
ON public.dm_messages
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT EXISTS (
      SELECT 1
      FROM public.dm_participants other
      WHERE other.conversation_id = dm_messages.conversation_id
        AND other.user_id <> (SELECT auth.uid())
        AND (
          are_users_blocked((SELECT auth.uid()), other.user_id)
          OR EXISTS (
            SELECT 1 FROM public.ignored_users iu
            WHERE (iu.ignorer_id = (SELECT auth.uid()) AND iu.ignored_id = other.user_id)
               OR (iu.ignorer_id = other.user_id AND iu.ignored_id = (SELECT auth.uid()))
          )
        )
    )
  )
);

DROP POLICY IF EXISTS "Participants can view dm messages" ON public.dm_messages;
CREATE POLICY "Participants can view dm messages"
ON public.dm_messages
FOR SELECT
TO authenticated
USING (
  is_dm_participant(conversation_id)
  AND (
    user_id = (SELECT auth.uid())
    OR NOT EXISTS (
      SELECT 1 FROM public.ignored_users iu
      WHERE iu.ignorer_id = (SELECT auth.uid())
        AND iu.ignored_id = dm_messages.user_id
    )
  )
  AND CASE
    WHEN EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    ) THEN (
      user_id = (SELECT auth.uid())
      OR NOT are_users_blocked((SELECT auth.uid()), user_id)
    )
    ELSE NOT EXISTS (
      SELECT 1
      FROM public.dm_participants other
      WHERE other.conversation_id = dm_messages.conversation_id
        AND other.user_id <> (SELECT auth.uid())
        AND are_users_blocked((SELECT auth.uid()), other.user_id)
    )
  END
);

-- Participants may pin; non-authors cannot change anything else.
DROP POLICY IF EXISTS "Participants can pin dm messages" ON public.dm_messages;
CREATE POLICY "Participants can pin dm messages"
ON public.dm_messages
FOR UPDATE
TO authenticated
USING (is_dm_participant(conversation_id))
WITH CHECK (is_dm_participant(conversation_id));

CREATE OR REPLACE FUNCTION public.enforce_dm_pin_only_for_others()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT DISTINCT FROM OLD.user_id THEN
    RETURN NEW;
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
     OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     OR NEW.is_system IS DISTINCT FROM OLD.is_system THEN
    RAISE EXCEPTION 'Only the author can edit a DM message';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_dm_pin_only_for_others ON public.dm_messages;
CREATE TRIGGER trg_enforce_dm_pin_only_for_others
BEFORE UPDATE ON public.dm_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_dm_pin_only_for_others();

-- 6) Group adds require friendship. Ignore blocks new DM seats.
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
    IF private.users_are_ignored(v_uid, NEW.user_id) THEN
      RAISE EXCEPTION 'Cannot add an ignored user';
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
    RETURN NEW;
  END IF;

  IF public.is_dm_participant(NEW.conversation_id) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cannot join this DM';
END;
$$;

-- 7) Voice seats must match a voice channel and that channel's server.
CREATE OR REPLACE FUNCTION public.enforce_voice_state_channel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
  v_type text;
BEGIN
  SELECT c.server_id, c.type INTO v_server, v_type
  FROM public.channels c
  WHERE c.id = NEW.channel_id;

  IF v_server IS NULL THEN
    RAISE EXCEPTION 'Voice channel not found';
  END IF;
  IF v_type IS DISTINCT FROM 'voice' THEN
    RAISE EXCEPTION 'Voice state requires a voice channel';
  END IF;
  NEW.server_id := v_server;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_voice_state_channel ON public.voice_states;
CREATE TRIGGER trg_enforce_voice_state_channel
BEFORE INSERT OR UPDATE OF channel_id, server_id ON public.voice_states
FOR EACH ROW
EXECUTE FUNCTION public.enforce_voice_state_channel();

-- 8) Channel history pages should not be filled with thread replies.
CREATE OR REPLACE FUNCTION public.get_channel_messages(
  p_channel_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamptz DEFAULT NULL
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
    WHERE rx.message_id = ANY (v_ids);
  END IF;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'reactions', v_reactions
  );
END;
$$;

-- 9) Unread counts respect Read Message History.
CREATE OR REPLACE FUNCTION public.get_unread_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  channels_json jsonb;
  dms_json jsonb;
BEGIN
  IF uid IS NULL THEN
    RETURN jsonb_build_object('channels', '[]'::jsonb, 'dms', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.latest_at DESC), '[]'::jsonb)
  INTO channels_json
  FROM (
    SELECT
      c.id AS channel_id,
      c.server_id,
      c.name AS channel_name,
      s.name AS server_name,
      s.icon_url AS server_icon,
      COUNT(m.id)::int AS unread_count,
      MAX(m.created_at) AS latest_at
    FROM public.channels c
    JOIN public.servers s ON s.id = c.server_id
    JOIN public.server_members sm
      ON sm.server_id = c.server_id AND sm.user_id = uid
    LEFT JOIN public.user_channel_reads r
      ON r.channel_id = c.id AND r.user_id = uid
    JOIN public.messages m
      ON m.channel_id = c.id
     AND m.user_id IS DISTINCT FROM uid
     AND COALESCE(m.is_system, false) = false
     AND m.created_at > COALESCE(r.last_read_at, '-infinity'::timestamptz)
     AND NOT public.are_users_blocked(uid, m.user_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.ignored_users iu
       WHERE iu.ignorer_id = uid AND iu.ignored_id = m.user_id
     )
     AND (
       private.has_channel_permission_for(uid, c.id, 'READ_MESSAGE_HISTORY')
       OR m.created_at >= now() - interval '1 minute'
     )
    WHERE c.type = 'text'
      AND private.has_channel_permission_for(uid, c.id, 'VIEW_CHANNEL')
    GROUP BY c.id, c.server_id, c.name, s.name, s.icon_url
    HAVING COUNT(m.id) > 0
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.latest_at DESC), '[]'::jsonb)
  INTO dms_json
  FROM (
    SELECT
      d.id AS conversation_id,
      d.is_group,
      d.name AS group_name,
      COUNT(m.id)::int AS unread_count,
      MAX(m.created_at) AS latest_at,
      (
        SELECT p.user_id
        FROM public.dm_participants p
        WHERE p.conversation_id = d.id AND p.user_id <> uid
        ORDER BY p.user_id
        LIMIT 1
      ) AS other_user_id,
      (
        SELECT pr.username
        FROM public.dm_participants p
        JOIN public.profiles pr ON pr.id = p.user_id
        WHERE p.conversation_id = d.id AND p.user_id <> uid
        ORDER BY p.user_id
        LIMIT 1
      ) AS other_username,
      (
        SELECT pr.avatar_url
        FROM public.dm_participants p
        JOIN public.profiles pr ON pr.id = p.user_id
        WHERE p.conversation_id = d.id AND p.user_id <> uid
        ORDER BY p.user_id
        LIMIT 1
      ) AS other_avatar_url
    FROM public.dm_conversations d
    JOIN public.dm_participants me
      ON me.conversation_id = d.id AND me.user_id = uid AND COALESCE(me.hidden, false) = false
    LEFT JOIN public.user_dm_reads r
      ON r.conversation_id = d.id AND r.user_id = uid
    JOIN public.dm_messages m
      ON m.conversation_id = d.id
     AND m.user_id IS DISTINCT FROM uid
     AND m.created_at > COALESCE(r.last_read_at, '-infinity'::timestamptz)
     AND NOT public.are_users_blocked(uid, m.user_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.ignored_users iu
       WHERE iu.ignorer_id = uid AND iu.ignored_id = m.user_id
     )
    WHERE
      d.is_group
      OR NOT EXISTS (
        SELECT 1
        FROM public.dm_participants p
        WHERE p.conversation_id = d.id
          AND p.user_id <> uid
          AND (
            public.are_users_blocked(uid, p.user_id)
            OR EXISTS (
              SELECT 1 FROM public.ignored_users iu
              WHERE iu.ignorer_id = uid AND iu.ignored_id = p.user_id
            )
          )
      )
    GROUP BY d.id, d.is_group, d.name
    HAVING COUNT(m.id) > 0
  ) t;

  RETURN jsonb_build_object('channels', channels_json, 'dms', dms_json);
END;
$$;

-- 10) Missed-call rows use profile names and respect 1:1 blocks.
CREATE OR REPLACE FUNCTION public.insert_missed_call_dm(
  p_conversation_id uuid,
  p_content text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_group boolean;
  v_kind text;
  v_duration text;
  v_caller text;
  v_peer text;
  v_peer_id uuid;
  v_content text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_content IS NULL
     OR (
       p_content NOT LIKE '[[missed_call]]|%'
       AND p_content NOT LIKE '__missed_call__|%'
     ) THEN
    RAISE EXCEPTION 'invalid missed call payload';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dm_participants dp
    WHERE dp.conversation_id = p_conversation_id AND dp.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not a participant';
  END IF;

  SELECT COALESCE(d.is_group, false) INTO v_group
  FROM public.dm_conversations d
  WHERE d.id = p_conversation_id;

  IF NOT COALESCE(v_group, false) AND EXISTS (
    SELECT 1
    FROM public.dm_participants other
    WHERE other.conversation_id = p_conversation_id
      AND other.user_id <> v_uid
      AND private.users_are_blocked(v_uid, other.user_id)
  ) THEN
    RAISE EXCEPTION 'blocked';
  END IF;

  v_kind := split_part(p_content, '|', 2);
  IF v_kind IS DISTINCT FROM 'video' THEN
    v_kind := 'voice';
  END IF;
  v_duration := split_part(p_content, '|', 5);
  IF v_duration !~ '^[0-9]+$' THEN
    v_duration := '30';
  END IF;

  SELECT COALESCE(username, 'Someone') INTO v_caller
  FROM public.profiles WHERE id = v_uid;

  SELECT other.user_id INTO v_peer_id
  FROM public.dm_participants other
  WHERE other.conversation_id = p_conversation_id
    AND other.user_id <> v_uid
  ORDER BY other.user_id
  LIMIT 1;

  SELECT COALESCE(username, 'Someone') INTO v_peer
  FROM public.profiles WHERE id = v_peer_id;

  v_content := '[[missed_call]]|' || v_kind || '|'
    || replace(COALESCE(v_caller, 'Someone'), '|', '') || '|'
    || replace(COALESCE(v_peer, 'Someone'), '|', '') || '|'
    || v_duration;

  PERFORM set_config('app.system_message', '1', true);
  INSERT INTO public.dm_messages (
    conversation_id, user_id, content, is_system, pinned
  ) VALUES (
    p_conversation_id, v_uid, v_content, true, false
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.insert_missed_call_dm(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insert_missed_call_dm(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.insert_missed_call_dm(uuid, text) TO authenticated;
