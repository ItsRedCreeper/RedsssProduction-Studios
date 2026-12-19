-- Pass 27: public preview must honor bans and member VIEW_CHANNEL,
-- 1:1 call rows must hide across a block/ignore, and message DELETE
-- must require VIEW_CHANNEL.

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
      ) AS profiles
    FROM public.messages m
    LEFT JOIN public.profiles p ON p.id = m.user_id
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
        (to_jsonb(c) - 'permission_overrides') || jsonb_build_object('permission_overrides', '{}'::jsonb)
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
        LIMIT 40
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

DROP POLICY IF EXISTS dm_call_sessions_select ON public.dm_call_sessions;
CREATE POLICY dm_call_sessions_select
  ON public.dm_call_sessions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = dm_call_sessions.conversation_id
        AND p.user_id = (SELECT auth.uid())
        AND COALESCE(p.hidden, false) = false
    )
    AND (
      EXISTS (
        SELECT 1 FROM public.dm_conversations d
        WHERE d.id = dm_call_sessions.conversation_id
          AND COALESCE(d.is_group, false) = true
      )
      OR NOT public.dm_conversation_peer_blocked_or_ignored(dm_call_sessions.conversation_id)
    )
  );

DROP POLICY IF EXISTS dm_call_participants_select ON public.dm_call_participants;
CREATE POLICY dm_call_participants_select
  ON public.dm_call_participants
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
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

CREATE OR REPLACE FUNCTION public.block_user(target_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF target_id IS NULL OR target_id = auth.uid() THEN
    RAISE EXCEPTION 'invalid target';
  END IF;

  DELETE FROM public.ignored_users
  WHERE ignorer_id = auth.uid() AND ignored_id = target_id;

  INSERT INTO public.blocked_users (blocker_id, blocked_id)
  VALUES (auth.uid(), target_id)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

  DELETE FROM public.friends
  WHERE (user_id = auth.uid() AND friend_id = target_id)
     OR (user_id = target_id AND friend_id = auth.uid());

  DELETE FROM public.voice_states
  WHERE user_id IN (auth.uid(), target_id)
    AND channel_id IN (
      SELECT vs1.channel_id
      FROM public.voice_states vs1
      JOIN public.voice_states vs2
        ON vs1.channel_id = vs2.channel_id
      WHERE vs1.user_id = auth.uid()
        AND vs2.user_id = target_id
    );

  -- Drop leftover 1:1 call rows so a block immediately hides ring/session metadata.
  DELETE FROM public.dm_call_participants cp
  WHERE cp.conversation_id IN (
    SELECT d.id
    FROM public.dm_conversations d
    JOIN public.dm_participants a ON a.conversation_id = d.id AND a.user_id = auth.uid()
    JOIN public.dm_participants b ON b.conversation_id = d.id AND b.user_id = target_id
    WHERE COALESCE(d.is_group, false) = false
  );

  DELETE FROM public.dm_call_sessions s
  WHERE s.conversation_id IN (
    SELECT d.id
    FROM public.dm_conversations d
    JOIN public.dm_participants a ON a.conversation_id = d.id AND a.user_id = auth.uid()
    JOIN public.dm_participants b ON b.conversation_id = d.id AND b.user_id = target_id
    WHERE COALESCE(d.is_group, false) = false
  );
END;
$$;

DROP POLICY IF EXISTS "Delete messages with permission" ON public.messages;
CREATE POLICY "Delete messages with permission"
  ON public.messages
  FOR DELETE
  USING (
    private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
    AND (
      (SELECT auth.uid()) = user_id
      OR private.has_channel_permission(channel_id, 'MANAGE_MESSAGES')
    )
  );
