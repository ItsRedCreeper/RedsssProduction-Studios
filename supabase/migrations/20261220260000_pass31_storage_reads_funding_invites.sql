-- Signed-in message and attachment reads failed because RLS called a helper
-- authenticated could not execute. Close leftover invite, preview, funding,
-- group-delete, mention, report, and session holes from the Pass 31 hunt.

GRANT EXECUTE ON FUNCTION private.viewer_can_read_channel_author(uuid, uuid)
  TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.list_recent_funding_contributions(integer) FROM anon;
REVOKE EXECUTE ON FUNCTION public.get_funding_total_raised() FROM anon;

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
    IF p_url !~ '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/(public|sign|authenticated)/message-attachments/'
       AND p_url !~ '^/storage/v1/object/(public|sign|authenticated)/message-attachments/' THEN
      RETURN NULL;
    END IF;
    idx := position(marker IN p_url);
    raw := substr(p_url, idx + length(marker));
    raw := split_part(raw, '?', 1);
    raw := split_part(raw, '#', 1);
    RETURN NULLIF(raw, '');
  END IF;
  IF p_url ~ '^(c|d)/[0-9a-f-]{36}/[0-9a-f-]{36}/.+'
     OR p_url ~ '^[0-9a-f-]{36}/[^/]+$' THEN
    RETURN split_part(split_part(p_url, '?', 1), '#', 1);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.group_conversation_is_empty(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    NOT EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = p_conversation_id
        AND p.user_id IS DISTINCT FROM (SELECT auth.uid())
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.dm_messages m
      WHERE m.conversation_id = p_conversation_id
    );
$$;

REVOKE ALL ON FUNCTION private.group_conversation_is_empty(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.group_conversation_is_empty(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "Owners can delete own group conversations" ON public.dm_conversations;
CREATE POLICY "Owners can delete own group conversations"
  ON public.dm_conversations
  FOR DELETE
  TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    AND COALESCE(is_group, false) = true
    AND private.group_conversation_is_empty(id)
  );

DROP POLICY IF EXISTS "Users manage own reads" ON public.user_channel_reads;
CREATE POLICY "Users manage own reads"
  ON public.user_channel_reads
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.channels c
      WHERE c.id = channel_id
        AND private.is_server_member(c.server_id)
        AND private.has_channel_permission(c.id, 'VIEW_CHANNEL')
    )
  );

CREATE OR REPLACE FUNCTION private.seed_channel_reads_on_join()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  INSERT INTO public.user_channel_reads (user_id, channel_id, last_read_at)
  SELECT NEW.user_id, c.id, now()
  FROM public.channels c
  WHERE c.server_id = NEW.server_id
  ON CONFLICT (user_id, channel_id) DO UPDATE
    SET last_read_at = EXCLUDED.last_read_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seed_channel_reads_on_join ON public.server_members;
CREATE TRIGGER trg_seed_channel_reads_on_join
  AFTER INSERT ON public.server_members
  FOR EACH ROW
  EXECUTE FUNCTION private.seed_channel_reads_on_join();

CREATE OR REPLACE FUNCTION private.clear_friend_invites_on_leave()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  DELETE FROM public.server_friend_invites
  WHERE server_id = OLD.server_id
    AND invitee_id = OLD.user_id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_clear_friend_invites_on_leave ON public.server_members;
CREATE TRIGGER trg_clear_friend_invites_on_leave
  AFTER DELETE ON public.server_members
  FOR EACH ROW
  EXECUTE FUNCTION private.clear_friend_invites_on_leave();

DROP POLICY IF EXISTS "Inviters can delete own friend invites" ON public.server_friend_invites;
CREATE POLICY "Inviters can delete own friend invites"
  ON public.server_friend_invites
  FOR DELETE
  TO authenticated
  USING (inviter_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION private.on_friend_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  requester text;
  avatar text;
BEGIN
  IF tg_op = 'INSERT' AND new.status = 'pending' THEN
    DELETE FROM public.notifications
    WHERE user_id = new.friend_id
      AND type = 'friend_request'
      AND meta ->> 'actor_id' = new.user_id::text;

    SELECT username, avatar_url INTO requester, avatar
    FROM public.profiles WHERE id = new.user_id;

    PERFORM public.create_notification(
      new.friend_id,
      'friend_request',
      coalesce(requester, 'Someone') || ' sent you a friend request',
      null,
      '/messenger/channels/@me?friends=pending',
      jsonb_build_object(
        'actor_id', new.user_id,
        'actor_name', coalesce(requester, 'Someone'),
        'actor_avatar_url', avatar
      )
    );
  END IF;
  RETURN new;
END;
$$;

DROP POLICY IF EXISTS "Users update own notifications" ON public.notifications;

CREATE OR REPLACE FUNCTION private.notification_still_visible(n notifications)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  message_id uuid;
  actor_id uuid;
BEGIN
  IF n.type IN ('mention', 'reply')
     OR coalesce(n.meta ->> 'message_id', '') <> '' THEN
    IF coalesce(n.meta ->> 'message_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    message_id := (n.meta ->> 'message_id')::uuid;
    IF coalesce(n.meta ->> 'conversation_id', '') <> '' THEN
      RETURN EXISTS (
        SELECT 1 FROM public.dm_messages m WHERE m.id = message_id
      );
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.messages m
      JOIN public.channels c ON c.id = m.channel_id
      JOIN public.server_members sm
        ON sm.server_id = c.server_id
       AND sm.user_id = n.user_id
      WHERE m.id = message_id
        AND m.created_at >= sm.joined_at
    );
  END IF;

  IF n.type = 'friend_request' THEN
    IF coalesce(n.meta ->> 'actor_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    actor_id := (n.meta ->> 'actor_id')::uuid;
    RETURN EXISTS (
      SELECT 1
      FROM public.friends f
      WHERE f.status = 'pending'
        AND f.user_id = actor_id
        AND f.friend_id = n.user_id
    );
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION private.stamp_typing_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_typing_updated_at ON public.typing_states;
CREATE TRIGGER trg_stamp_typing_updated_at
  BEFORE INSERT OR UPDATE ON public.typing_states
  FOR EACH ROW
  EXECUTE FUNCTION private.stamp_typing_updated_at();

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
    WHERE p.id = NEW.reply_to_id
      AND p.channel_id = NEW.channel_id
      AND p.thread_id IS NOT DISTINCT FROM NEW.thread_id
  ) THEN
    RAISE EXCEPTION 'Reply must reference a message in the same channel';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_title_len,
  DROP CONSTRAINT IF EXISTS reports_description_len,
  DROP CONSTRAINT IF EXISTS reports_extra_len;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_title_len CHECK (char_length(title) BETWEEN 1 AND 120),
  ADD CONSTRAINT reports_description_len CHECK (char_length(description) BETWEEN 1 AND 4000),
  ADD CONSTRAINT reports_extra_len CHECK (extra IS NULL OR octet_length(extra::text) <= 8000);

CREATE OR REPLACE FUNCTION public.revoke_user_auth_sessions(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;
  DELETE FROM auth.refresh_tokens WHERE user_id = p_user_id::text;
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
  DELETE FROM public.account_active_sessions WHERE user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_user_auth_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_auth_sessions(uuid) TO service_role;

DROP POLICY IF EXISTS "Authors can update own dm messages" ON public.dm_messages;
CREATE POLICY "Authors can update own dm messages"
  ON public.dm_messages
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND is_dm_participant(conversation_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.dm_conversations d
        WHERE d.id = dm_messages.conversation_id
          AND COALESCE(d.is_group, false) = true
      )
      OR NOT public.dm_conversation_peer_blocked_or_ignored(conversation_id)
    )
  )
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND is_dm_participant(conversation_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.dm_conversations d
        WHERE d.id = dm_messages.conversation_id
          AND COALESCE(d.is_group, false) = true
      )
      OR NOT public.dm_conversation_peer_blocked_or_ignored(conversation_id)
    )
  );

CREATE OR REPLACE FUNCTION public.get_channel_messages(p_channel_id uuid, p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        WHEN NOT v_history AND parent.created_at < now() - interval '1 minute' THEN NULL
        WHEN private.viewer_hides_author(parent.user_id) AND NOT v_manage THEN
          jsonb_build_object(
            'id', parent.id,
            'content', '',
            'user_id', parent.user_id,
            'profiles', NULL
          )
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
      ON parent.id = m.reply_to_id
     AND parent.channel_id = m.channel_id
     AND parent.thread_id IS NOT DISTINCT FROM m.thread_id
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
$function$;

CREATE OR REPLACE FUNCTION public.get_public_channel_messages(p_channel_id uuid, p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_limit integer;
  v_rows jsonb;
  v_member boolean;
  v_can_history boolean;
  v_server_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = v_server_id
      AND b.user_id = auth.uid()
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RETURN '[]'::jsonb;
  END IF;

  v_member := private.is_server_member(v_server_id);

  IF COALESCE(v_member, false) THEN
    IF NOT private.has_channel_permission(p_channel_id, 'VIEW_CHANNEL') THEN
      RETURN '[]'::jsonb;
    END IF;
    v_can_history := private.has_channel_permission(p_channel_id, 'READ_MESSAGE_HISTORY');
  ELSE
    IF NOT private.preview_guest_can_view_channel(p_channel_id) THEN
      RETURN '[]'::jsonb;
    END IF;
    v_can_history := NOT private.channel_history_hidden_from_everyone(p_channel_id);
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
      m.attachments,
      m.message_kind,
      m.poll,
      m.forwarded_from,
      m.is_system,
      jsonb_build_object(
        'id', p.id,
        'username', COALESCE(p.username, 'Unknown'),
        'avatar_url', p.avatar_url,
        'status', CASE
          WHEN NOT COALESCE(v_member, false) THEN 'offline'
          WHEN m.user_id = auth.uid() THEN COALESCE(p.status, 'offline')
          WHEN NOT private.can_view_presence(auth.uid(), m.user_id)
            OR private.users_are_blocked(auth.uid(), m.user_id)
            OR COALESCE(p.manual_status, '') = 'offline'
            OR COALESCE(p.status, 'offline') = 'offline'
            OR p.last_seen_at IS NULL
            OR p.last_seen_at <= now() - interval '2 minutes'
            THEN 'offline'
          ELSE p.status
        END
      ) AS profiles,
      CASE
        WHEN parent.id IS NULL THEN NULL
        WHEN NOT v_can_history AND parent.created_at < now() - interval '1 minute' THEN NULL
        WHEN private.viewer_hides_author(parent.user_id) THEN
          jsonb_build_object(
            'id', parent.id,
            'content', '',
            'user_id', parent.user_id,
            'profiles', NULL
          )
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
    FROM public.messages m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    LEFT JOIN public.messages parent
      ON parent.id = m.reply_to_id
     AND parent.channel_id = m.channel_id
     AND parent.thread_id IS NULL
    LEFT JOIN public.profiles pp ON pp.id = parent.user_id
    WHERE m.channel_id = p_channel_id
      AND m.thread_id IS NULL
      AND NOT private.viewer_hides_author(m.user_id)
      AND (v_can_history OR m.created_at >= now() - interval '1 minute')
      AND (p_before IS NULL OR m.created_at < p_before)
    ORDER BY m.created_at DESC
    LIMIT v_limit
  ) r;

  RETURN v_rows;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_message_mentions(p_message_id uuid, p_channel_id uuid, p_author_id uuid, p_content text)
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
  v_scan text;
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
  IF v_msg_created IS NULL OR v_msg_created < now() - interval '2 minutes' THEN
    RETURN;
  END IF;
  p_content := v_stored;
  v_scan := private.without_markdown_code(p_content);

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
      regexp_replace(
        regexp_replace(COALESCE(p_content, ''), '\|\|.*?\|\|', 'Spoiler', 'g'),
        '<a?:([A-Za-z0-9_]+):[0-9a-fA-F-]{36}>',
        ':\1:',
        'g'
      ),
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
    FROM regexp_matches(v_scan, '<@(?!&)([0-9a-fA-F-]{36})>', 'g') AS m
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
      FROM regexp_matches(v_scan, '<@&([0-9a-fA-F-]{36})>', 'g') AS m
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

    v_everyone := v_scan ~* '(^|[[:space:]])@everyone([^[:alnum:]_]|$)';
    v_here := v_scan ~* '(^|[[:space:]])@here([^[:alnum:]_]|$)';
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
              COALESCE(p.manual_status, '') <> 'offline'
              AND COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
              AND p.last_seen_at IS NOT NULL
              AND p.last_seen_at > now() - interval '2 minutes'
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

CREATE OR REPLACE FUNCTION public.join_server_via_invite(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  IF v_invite.creator_id IS NULL
     OR (
       v_invite.creator_id <> v_server.owner_id
       AND NOT EXISTS (
         SELECT 1
         FROM public.server_members sm
         WHERE sm.server_id = v_server.id
           AND sm.user_id = v_invite.creator_id
       )
     ) THEN
    RAISE EXCEPTION 'Invite not found';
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

    INSERT INTO public.user_channel_reads (user_id, channel_id, last_read_at)
    SELECT uid, c.id, now()
    FROM public.channels c
    WHERE c.server_id = v_server.id
    ON CONFLICT (user_id, channel_id) DO UPDATE
      SET last_read_at = EXCLUDED.last_read_at;

    DELETE FROM public.notifications n
    WHERE n.user_id = uid
      AND n.type IN ('mention', 'reply')
      AND (
        n.meta->>'server_id' = v_server.id::text
        OR EXISTS (
          SELECT 1
          FROM public.channels c
          WHERE c.server_id = v_server.id
            AND c.id::text = n.meta->>'channel_id'
        )
      );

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
$function$;
