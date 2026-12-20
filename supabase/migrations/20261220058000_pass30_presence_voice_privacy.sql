-- Pass 30 follow-up: Invisible and stale presence still leaked through
-- preview, Discover, and invite counts. Voice block checks also answered
-- occupancy questions for channels the caller cannot view.

CREATE OR REPLACE FUNCTION public.heartbeat_presence(
  p_status text,
  p_manual_status text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
  next_manual text;
  current_manual text;
  next_status text;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('online', 'idle', 'dnd', 'offline') THEN
    RAISE EXCEPTION 'Invalid status';
  END IF;

  IF p_manual_status IS NOT NULL THEN
    IF p_manual_status NOT IN ('online', 'idle', 'dnd', 'offline') THEN
      RAISE EXCEPTION 'Invalid manual status';
    END IF;
    next_manual := p_manual_status;
  END IF;

  SELECT p.manual_status INTO current_manual
  FROM public.profiles p
  WHERE p.id = uid;

  -- Invisible stays offline even if a modified client heartbeats online.
  next_status := CASE
    WHEN COALESCE(next_manual, current_manual, '') = 'offline' THEN 'offline'
    ELSE p_status
  END;

  UPDATE public.profiles
  SET
    status = next_status,
    last_seen_at = now(),
    manual_status = COALESCE(next_manual, manual_status)
  WHERE id = uid;
END;
$$;

REVOKE ALL ON FUNCTION public.heartbeat_presence(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.heartbeat_presence(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.voice_channel_blocked_for_me(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL OR p_channel_id IS NULL THEN
    RETURN true;
  END IF;

  -- Occupancy is only meaningful for a channel the caller can view.
  -- Returning false here does not grant join; token and seat checks still apply.
  IF NOT private.has_channel_permission_for(me, p_channel_id, 'VIEW_CHANNEL') THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.voice_states vs
    WHERE vs.channel_id = p_channel_id
      AND vs.user_id IS DISTINCT FROM me
      AND private.users_are_blocked(me, vs.user_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.voice_channel_blocked_for_me(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.voice_channel_blocked_for_me(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.discover_server_stats()
RETURNS TABLE(server_id uuid, member_count bigint, online_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    sm.server_id,
    COUNT(*)::bigint AS member_count,
    COUNT(*) FILTER (
      WHERE COALESCE(p.manual_status, '') <> 'offline'
        AND COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
        AND p.last_seen_at IS NOT NULL
        AND p.last_seen_at > now() - interval '2 minutes'
    )::bigint AS online_count
  FROM public.server_members sm
  INNER JOIN public.servers s
    ON s.id = sm.server_id
   AND s.is_public = true
  INNER JOIN public.profiles p
    ON p.id = sm.user_id
  GROUP BY sm.server_id;
$$;

CREATE OR REPLACE FUNCTION public.get_invite_preview(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_invite public.invites%ROWTYPE;
  v_server public.servers%ROWTYPE;
  v_member_count int;
  v_online_count int;
  v_joined boolean;
  v_expired boolean;
  v_banned boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_invite
  FROM public.invites i
  WHERE i.code = p_code;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = v_invite.server_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_banned := EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = v_server.id
      AND b.user_id = v_uid
      AND (b.expires_at IS NULL OR b.expires_at > now())
  );
  IF v_banned THEN
    RETURN NULL;
  END IF;

  v_joined := EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = v_server.id AND sm.user_id = v_uid
  );

  v_expired :=
    (v_invite.expires_at IS NOT NULL AND v_invite.expires_at < now())
    OR (v_invite.max_uses IS NOT NULL AND v_invite.uses >= v_invite.max_uses);

  IF (v_expired OR v_server.invites_paused)
     AND NOT v_server.is_public
     AND NOT v_joined THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*)::int INTO v_member_count
  FROM public.server_members sm
  WHERE sm.server_id = v_server.id;

  SELECT COUNT(*)::int INTO v_online_count
  FROM public.server_members sm
  INNER JOIN public.profiles p ON p.id = sm.user_id
  WHERE sm.server_id = v_server.id
    AND COALESCE(p.manual_status, '') <> 'offline'
    AND COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
    AND p.last_seen_at IS NOT NULL
    AND p.last_seen_at > now() - interval '2 minutes';

  RETURN jsonb_build_object(
    'invite', jsonb_build_object(
      'id', v_invite.id,
      'code', v_invite.code,
      'server_id', v_invite.server_id,
      'channel_id', v_invite.channel_id,
      'max_uses', v_invite.max_uses,
      'uses', v_invite.uses,
      'expires_at', v_invite.expires_at,
      'is_permanent', v_invite.is_permanent,
      'expired', v_expired
    ),
    'server', jsonb_build_object(
      'id', v_server.id,
      'name', v_server.name,
      'description', v_server.description,
      'icon_url', v_server.icon_url,
      'is_public', v_server.is_public,
      'invites_paused', v_server.invites_paused
    ),
    'member_count', v_member_count,
    'online_count', v_online_count,
    'joined', v_joined
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_invite_preview(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_invite_preview(text) TO authenticated;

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
            WHEN NOT COALESCE(v_member, false) THEN 'offline'
            WHEN sm.user_id = auth.uid() THEN COALESCE(p.status, 'offline')
            WHEN NOT private.can_view_presence(auth.uid(), sm.user_id)
              OR private.users_are_blocked(auth.uid(), sm.user_id)
              OR COALESCE(p.manual_status, '') = 'offline'
              OR COALESCE(p.status, 'offline') = 'offline'
              OR p.last_seen_at IS NULL
              OR p.last_seen_at <= now() - interval '2 minutes'
              THEN 'offline'
            ELSE p.status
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

REVOKE ALL ON FUNCTION public.get_public_server_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_server_preview(uuid) TO authenticated;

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

REVOKE ALL ON FUNCTION public.get_public_channel_messages(uuid, integer, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_channel_messages(uuid, integer, timestamp with time zone) TO authenticated;
