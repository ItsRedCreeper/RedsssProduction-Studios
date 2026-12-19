-- Pass 29: DM recipients can open forwarded attachments, preview guests can
-- open forwarded/legacy files that a previewable message already shows, and
-- public preview returns poll payloads plus tallies.

DROP POLICY IF EXISTS message_attachments_read_scoped ON storage.objects;
CREATE POLICY message_attachments_read_scoped
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'message-attachments'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (storage.foldername(name))[3] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (
      (
        (storage.foldername(name))[1] = 'c'
        AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
        AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'READ_MESSAGE_HISTORY')
          OR created_at >= now() - interval '1 minute'
        )
      )
      OR (
        (storage.foldername(name))[1] = 'c'
        AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'READ_MESSAGE_HISTORY')
          OR created_at >= now() - interval '1 minute'
        )
        AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
        AND EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE m.channel_id = ((storage.foldername(objects.name))[2])::uuid
            AND (
              private.attachment_mentions(coalesce(m.attachment_url, ''), objects.name)
              OR private.attachment_mentions(coalesce(m.attachments::text, ''), objects.name)
            )
            AND NOT private.viewer_hides_author(m.user_id)
        )
      )
      OR (
        (storage.foldername(name))[1] = 'd'
        AND public.is_dm_participant(((storage.foldername(name))[2])::uuid)
        AND NOT private.users_are_blocked((SELECT auth.uid()), ((storage.foldername(name))[3])::uuid)
        AND NOT EXISTS (
          SELECT 1
          FROM public.ignored_users iu
          WHERE iu.ignorer_id = (SELECT auth.uid())
            AND iu.ignored_id = ((storage.foldername(objects.name))[3])::uuid
        )
        AND (
          EXISTS (
            SELECT 1
            FROM public.dm_conversations d
            WHERE d.id = ((storage.foldername(objects.name))[2])::uuid
              AND coalesce(d.is_group, false) = true
          )
          OR NOT private.dm_conversation_peer_blocked(((storage.foldername(name))[2])::uuid)
        )
        AND (
          (storage.foldername(name))[3] = (SELECT auth.uid())::text
          OR EXISTS (
            SELECT 1
            FROM public.dm_messages d
            WHERE d.conversation_id = ((storage.foldername(objects.name))[2])::uuid
              AND (
                private.attachment_mentions(coalesce(d.attachment_url, ''), objects.name)
                OR private.attachment_mentions(coalesce(d.attachments::text, ''), objects.name)
              )
              AND NOT private.viewer_hides_author(d.user_id)
          )
        )
      )
      OR (
        (storage.foldername(name))[1] = ANY (ARRAY['c', 'd'])
        AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
        AND EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE m.forwarded_from IS NOT NULL
            AND (
              private.attachment_mentions(coalesce(m.attachment_url, ''), objects.name)
              OR private.attachment_mentions(coalesce(m.attachments::text, ''), objects.name)
            )
            AND private.has_channel_permission_for((SELECT auth.uid()), m.channel_id, 'VIEW_CHANNEL')
            AND (
              private.has_channel_permission_for((SELECT auth.uid()), m.channel_id, 'READ_MESSAGE_HISTORY')
              OR m.created_at >= now() - interval '1 minute'
            )
            AND NOT private.viewer_hides_author(m.user_id)
        )
      )
      OR (
        (storage.foldername(name))[1] = ANY (ARRAY['c', 'd'])
        AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
        AND EXISTS (
          SELECT 1
          FROM public.dm_messages d
          WHERE (
              private.attachment_mentions(coalesce(d.attachment_url, ''), objects.name)
              OR private.attachment_mentions(coalesce(d.attachments::text, ''), objects.name)
            )
            AND public.is_dm_participant(d.conversation_id)
            AND NOT private.viewer_hides_author(d.user_id)
        )
      )
    )
  );

CREATE OR REPLACE FUNCTION public.can_preview_message_attachment(p_path text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_parts text[];
  v_author uuid;
BEGIN
  IF auth.uid() IS NULL OR p_path IS NULL OR position('..' IN p_path) > 0 OR left(p_path, 1) = '/' THEN
    RETURN false;
  END IF;

  v_parts := string_to_array(p_path, '/');
  IF v_parts IS NULL THEN
    RETURN false;
  END IF;

  IF coalesce(array_length(v_parts, 1), 0) = 4
     AND v_parts[1] IN ('c', 'd')
     AND v_parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND v_parts[3] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND length(v_parts[4]) > 0 THEN
    v_author := v_parts[3]::uuid;
  ELSIF coalesce(array_length(v_parts, 1), 0) = 2
     AND v_parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND length(v_parts[2]) > 0 THEN
    v_author := v_parts[1]::uuid;
  ELSE
    RETURN false;
  END IF;

  IF private.viewer_hides_author(v_author) THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.messages m
    JOIN public.channels c ON c.id = m.channel_id
    WHERE m.thread_id IS NULL
      AND NOT private.viewer_hides_author(m.user_id)
      AND (
        private.attachment_mentions(coalesce(m.attachment_url, ''), p_path)
        OR private.attachment_mentions(coalesce(m.attachments::text, ''), p_path)
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.server_bans b
        WHERE b.server_id = c.server_id
          AND b.user_id = auth.uid()
          AND (b.expires_at IS NULL OR b.expires_at > now())
      )
      AND (
        CASE
          WHEN private.is_server_member(c.server_id) THEN
            private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
            AND (
              private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
              OR m.created_at >= now() - interval '1 minute'
            )
          ELSE
            private.preview_guest_can_view_channel(m.channel_id)
            AND (
              NOT private.channel_history_hidden_from_everyone(m.channel_id)
              OR m.created_at >= now() - interval '1 minute'
            )
        END
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.can_preview_message_attachment(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_preview_message_attachment(text) TO authenticated;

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

REVOKE ALL ON FUNCTION public.get_public_channel_messages(uuid, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_channel_messages(uuid, integer, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_public_poll_tallies(p_message_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_ids uuid[];
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
  INTO v_ids
  FROM (
    SELECT DISTINCT unnest(coalesce(p_message_ids, ARRAY[]::uuid[])) AS id
    LIMIT 100
  ) s;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'message_id', t.message_id,
    'option_index', t.option_index,
    'votes', t.votes
  )), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT v.message_id, v.option_index, count(*)::integer AS votes
    FROM public.poll_votes v
    JOIN public.messages m ON m.id = v.message_id
    JOIN public.channels c ON c.id = m.channel_id
    WHERE v.message_id = ANY (v_ids)
      AND m.thread_id IS NULL
      AND m.message_kind = 'poll'
      AND NOT private.viewer_hides_author(m.user_id)
      AND NOT private.viewer_hides_author(v.user_id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.server_bans b
        WHERE b.server_id = c.server_id
          AND b.user_id = auth.uid()
          AND (b.expires_at IS NULL OR b.expires_at > now())
      )
      AND (
        CASE
          WHEN private.is_server_member(c.server_id) THEN
            private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
            AND (
              private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
              OR m.created_at >= now() - interval '1 minute'
            )
          ELSE
            private.preview_guest_can_view_channel(m.channel_id)
            AND (
              NOT private.channel_history_hidden_from_everyone(m.channel_id)
              OR m.created_at >= now() - interval '1 minute'
            )
        END
      )
    GROUP BY v.message_id, v.option_index
  ) t;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_poll_tallies(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_poll_tallies(uuid[]) TO authenticated;
