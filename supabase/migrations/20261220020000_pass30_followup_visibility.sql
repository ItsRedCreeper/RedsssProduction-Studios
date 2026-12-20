-- Pass 30 follow-up: hidden reply authors, public reply quotes, ignored mutuals,
-- AutoMod poll text, @everyone punctuation, full preview rosters, and server-side
-- mention stripping.

CREATE OR REPLACE FUNCTION public.hidden_reply_authors(p_message_ids uuid[])
RETURNS TABLE(id uuid, user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT m.id, m.user_id
  FROM public.messages m
  WHERE m.id = ANY (COALESCE(p_message_ids, ARRAY[]::uuid[]))
    AND auth.uid() IS NOT NULL
    AND private.viewer_hides_author(m.user_id)
    AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
  UNION ALL
  SELECT d.id, d.user_id
  FROM public.dm_messages d
  WHERE d.id = ANY (COALESCE(p_message_ids, ARRAY[]::uuid[]))
    AND auth.uid() IS NOT NULL
    AND private.viewer_hides_author(d.user_id)
    AND public.is_dm_participant(d.conversation_id);
$$;

REVOKE ALL ON FUNCTION public.hidden_reply_authors(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hidden_reply_authors(uuid[]) TO authenticated;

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
  v_history boolean;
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
        WHEN private.viewer_hides_author(parent.user_id) THEN
          jsonb_build_object(
            'id', parent.id,
            'content', '',
            'user_id', parent.user_id,
            'profiles', NULL
          )
        WHEN NOT v_history AND parent.created_at < now() - interval '1 minute' THEN NULL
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
        AND (
          v_history
          OR m2.created_at >= now() - interval '1 minute'
        )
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
          WHEN private.users_are_blocked(auth.uid(), m.user_id) THEN 'offline'
          WHEN COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
            AND COALESCE(p.manual_status, '') <> 'offline' THEN p.status
          ELSE 'offline'
        END
      ) AS profiles,
      CASE
        WHEN parent.id IS NULL THEN NULL
        WHEN private.viewer_hides_author(parent.user_id) THEN
          jsonb_build_object(
            'id', parent.id,
            'content', '',
            'user_id', parent.user_id,
            'profiles', NULL
          )
        WHEN NOT v_can_history AND parent.created_at < now() - interval '1 minute' THEN NULL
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
      ON parent.id = m.reply_to_id AND parent.channel_id = m.channel_id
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
$$;

CREATE OR REPLACE FUNCTION public.get_public_server_preview(p_server_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server public.servers%ROWTYPE;
  v_result jsonb;
  v_member boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = p_server_id
    AND s.is_public = true;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = p_server_id
      AND b.user_id = auth.uid()
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RETURN NULL;
  END IF;

  v_member := private.is_server_member(p_server_id);

  SELECT jsonb_build_object(
    'server', to_jsonb(v_server),
    'channels', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(c) - 'permission_overrides') || jsonb_build_object(
          'permission_overrides', '{}'::jsonb,
          'history_hidden', CASE
            WHEN COALESCE(v_member, false) THEN
              NOT private.has_channel_permission(c.id, 'READ_MESSAGE_HISTORY')
            ELSE
              private.channel_history_hidden_from_everyone(c.id)
          END
        )
        ORDER BY c.position, c.name
      )
      FROM public.channels c
      WHERE c.server_id = p_server_id
        AND (
          CASE
            WHEN COALESCE(v_member, false) THEN private.has_channel_permission(c.id, 'VIEW_CHANNEL')
            ELSE private.preview_guest_can_view_channel(c.id)
          END
        )
    ), '[]'::jsonb),
    'categories', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(cat) - 'permission_overrides') || jsonb_build_object('permission_overrides', '{}'::jsonb)
        ORDER BY cat.position, cat.name
      )
      FROM public.channel_categories cat
      WHERE cat.server_id = p_server_id
        AND EXISTS (
          SELECT 1 FROM public.channels c
          WHERE c.server_id = p_server_id
            AND c.category_id = cat.id
            AND (
              CASE
                WHEN COALESCE(v_member, false) THEN private.has_channel_permission(c.id, 'VIEW_CHANNEL')
                ELSE private.preview_guest_can_view_channel(c.id)
              END
            )
        )
    ), '[]'::jsonb),
    'members', COALESCE((
      SELECT jsonb_agg(m ORDER BY m.joined_at)
      FROM (
        SELECT
          sm.user_id,
          sm.nickname,
          sm.joined_at,
          COALESCE(p.username, 'Unknown') AS username,
          p.avatar_url,
          CASE
            WHEN NOT v_member THEN 'offline'
            WHEN private.users_are_blocked(auth.uid(), sm.user_id) THEN 'offline'
            WHEN COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd') THEN p.status
            ELSE 'offline'
          END AS status
        FROM public.server_members sm
        LEFT JOIN public.profiles p ON p.id = sm.user_id
        WHERE sm.server_id = p_server_id
        ORDER BY sm.joined_at
      ) m
    ), '[]'::jsonb),
    'member_count', (
      SELECT COUNT(*)::int
      FROM public.server_members sm
      WHERE sm.server_id = p_server_id
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_mutual_friends(other_user_id uuid)
RETURNS TABLE(id uuid, username text, avatar_url text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH my_friends AS (
    SELECT CASE
      WHEN f.user_id = auth.uid() THEN f.friend_id
      ELSE f.user_id
    END AS friend_id
    FROM public.friends f
    WHERE f.status = 'accepted'
      AND (f.user_id = auth.uid() OR f.friend_id = auth.uid())
  ),
  their_friends AS (
    SELECT CASE
      WHEN f.user_id = other_user_id THEN f.friend_id
      ELSE f.user_id
    END AS friend_id
    FROM public.friends f
    WHERE f.status = 'accepted'
      AND (f.user_id = other_user_id OR f.friend_id = other_user_id)
  )
  SELECT p.id, p.username, p.avatar_url, p.status
  FROM my_friends m
  JOIN their_friends t ON t.friend_id = m.friend_id
  JOIN public.profiles p ON p.id = m.friend_id
  WHERE m.friend_id IS DISTINCT FROM auth.uid()
    AND m.friend_id IS DISTINCT FROM other_user_id
    AND auth.uid() IS NOT NULL
    AND other_user_id IS NOT NULL
    AND auth.uid() <> other_user_id
    AND NOT private.users_are_blocked(auth.uid(), other_user_id)
    AND NOT private.users_are_blocked(auth.uid(), m.friend_id)
    AND NOT private.users_are_blocked(other_user_id, m.friend_id)
    AND NOT private.users_are_ignored(auth.uid(), m.friend_id)
    AND NOT private.users_are_ignored(auth.uid(), other_user_id)
  ORDER BY p.username;
$$;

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
  v_option jsonb;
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
    v_content := v_content || ' ' || lower(COALESCE(NEW.poll->>'question', ''));
    IF jsonb_typeof(NEW.poll->'options') = 'array' THEN
      FOR v_option IN SELECT value FROM jsonb_array_elements(NEW.poll->'options')
      LOOP
        IF jsonb_typeof(v_option) = 'string' THEN
          v_content := v_content || ' ' || lower(trim(both '"' from v_option::text));
        ELSIF jsonb_typeof(v_option) = 'object' THEN
          v_content := v_content || ' ' || lower(COALESCE(v_option->>'text', v_option->>'label', ''));
        END IF;
      END LOOP;
    END IF;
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

CREATE OR REPLACE FUNCTION private.strip_unauthorized_channel_mentions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.channel_id IS NULL OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF COALESCE(NEW.forwarded_from IS NOT NULL, false) THEN
    RETURN NEW;
  END IF;
  IF private.has_channel_permission_for(NEW.user_id, NEW.channel_id, 'MENTION_EVERYONE') THEN
    RETURN NEW;
  END IF;
  NEW.content := regexp_replace(
    COALESCE(NEW.content, ''),
    '<@&[0-9a-fA-F-]{36}>',
    '',
    'g'
  );
  NEW.content := regexp_replace(
    NEW.content,
    '(^|[[:space:]])@(everyone|here)([^[:alnum:]_]|$)',
    '\1\3',
    'gi'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_strip_unauthorized_channel_mentions ON public.messages;
CREATE TRIGGER trg_strip_unauthorized_channel_mentions
BEFORE INSERT OR UPDATE OF content ON public.messages
FOR EACH ROW
EXECUTE FUNCTION private.strip_unauthorized_channel_mentions();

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

    v_everyone := p_content ~* '(^|[[:space:]])@everyone([^[:alnum:]_]|$)';
    v_here := p_content ~* '(^|[[:space:]])@here([^[:alnum:]_]|$)';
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
