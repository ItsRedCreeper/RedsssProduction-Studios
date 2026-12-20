-- History-gated replies were still exposing hidden parent author ids, thread
-- starter ids, and hidden_reply_authors rows. The DM block/ignore helper also
-- answered for conversations the caller is not in.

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
$function$;

CREATE OR REPLACE FUNCTION public.hidden_reply_authors(p_message_ids uuid[])
 RETURNS TABLE(id uuid, user_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT m.id, m.user_id
  FROM public.messages m
  WHERE m.id = ANY (COALESCE(p_message_ids, ARRAY[]::uuid[]))
    AND auth.uid() IS NOT NULL
    AND private.viewer_hides_author(m.user_id)
    AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
    AND (
      private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
      OR m.created_at >= now() - interval '1 minute'
    )
  UNION ALL
  SELECT d.id, d.user_id
  FROM public.dm_messages d
  WHERE d.id = ANY (COALESCE(p_message_ids, ARRAY[]::uuid[]))
    AND auth.uid() IS NOT NULL
    AND private.viewer_hides_author(d.user_id)
    AND public.is_dm_participant(d.conversation_id);
$function$;

REVOKE ALL ON FUNCTION public.hidden_reply_authors(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hidden_reply_authors(uuid[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_channel_threads(p_server_id uuid)
 RETURNS TABLE(id uuid, channel_id uuid, server_id uuid, starter_message_id uuid, name text, creator_id uuid, archived boolean, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    t.id,
    t.channel_id,
    t.server_id,
    CASE
      WHEN t.starter_message_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.id = t.starter_message_id
          AND m.channel_id = t.channel_id
          AND private.has_channel_permission_for(auth.uid(), m.channel_id, 'VIEW_CHANNEL')
          AND (
            private.has_channel_permission_for(auth.uid(), m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND NOT private.viewer_hides_author(m.user_id)
      ) THEN t.starter_message_id
      ELSE NULL
    END AS starter_message_id,
    CASE
      WHEN t.starter_message_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.id = t.starter_message_id
          AND m.channel_id = t.channel_id
          AND private.has_channel_permission_for(auth.uid(), m.channel_id, 'VIEW_CHANNEL')
          AND (
            private.has_channel_permission_for(auth.uid(), m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND NOT private.viewer_hides_author(m.user_id)
      ) THEN t.name
      ELSE 'Thread'
    END AS name,
    t.creator_id,
    t.archived,
    t.created_at
  FROM public.channel_threads t
  WHERE t.server_id = p_server_id
    AND auth.uid() IS NOT NULL
    AND private.is_server_member(t.server_id)
    AND (
      private.has_server_permission(t.server_id, 'ADMINISTRATOR')
      OR private.has_channel_permission(t.channel_id, 'VIEW_CHANNEL')
      OR EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = t.server_id AND s.owner_id = auth.uid()
      )
    );
$function$;

CREATE OR REPLACE FUNCTION public.dm_conversation_peer_blocked_or_ignored(p_conversation_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL OR p_conversation_id IS NULL THEN
    RETURN true;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.dm_participants p
    WHERE p.conversation_id = p_conversation_id
      AND p.user_id = me
      AND COALESCE(p.hidden, false) = false
  ) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.dm_participants other
    WHERE other.conversation_id = p_conversation_id
      AND other.user_id IS DISTINCT FROM me
      AND (
        private.users_are_blocked(me, other.user_id)
        OR private.users_are_ignored(me, other.user_id)
      )
  );
END;
$function$;
