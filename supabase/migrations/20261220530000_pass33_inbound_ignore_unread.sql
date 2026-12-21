-- People who ignored you must not keep a 1:1 in unread, and the client needs
-- the ignorer list because ignored_users SELECT is own-rows only.

CREATE OR REPLACE FUNCTION public.list_inbound_ignorers()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(array_agg(iu.ignorer_id), '{}'::uuid[])
  FROM public.ignored_users iu
  WHERE auth.uid() IS NOT NULL
    AND iu.ignored_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.list_inbound_ignorers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_inbound_ignorers() TO authenticated, service_role;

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
     AND m.thread_id IS NULL
     AND m.user_id IS DISTINCT FROM uid
     AND COALESCE(m.is_system, false) = false
     AND m.created_at > GREATEST(
       COALESCE(r.last_read_at, sm.joined_at),
       sm.joined_at
     )
     AND NOT public.are_users_blocked(uid, m.user_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.ignored_users iu
       WHERE iu.ignorer_id = uid AND iu.ignored_id = m.user_id
     )
     AND (
       private.has_channel_permission_for(uid, c.id, 'READ_MESSAGE_HISTORY')
       OR m.created_at >= now() - interval '1 minute'
     )
    WHERE c.type IN ('text', 'voice')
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
        WHERE p.conversation_id = d.id
          AND p.user_id <> uid
          AND NOT private.users_are_blocked(uid, p.user_id)
        ORDER BY p.user_id
        LIMIT 1
      ) AS other_user_id,
      (
        SELECT pr.username
        FROM public.dm_participants p
        JOIN public.profiles pr ON pr.id = p.user_id
        WHERE p.conversation_id = d.id
          AND p.user_id <> uid
          AND NOT private.users_are_blocked(uid, p.user_id)
        ORDER BY p.user_id
        LIMIT 1
      ) AS other_username,
      (
        SELECT pr.avatar_url
        FROM public.dm_participants p
        JOIN public.profiles pr ON pr.id = p.user_id
        WHERE p.conversation_id = d.id
          AND p.user_id <> uid
          AND NOT private.users_are_blocked(uid, p.user_id)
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
     AND COALESCE(m.is_system, false) = false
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
            OR private.users_are_ignored(uid, p.user_id)
          )
      )
    GROUP BY d.id, d.is_group, d.name
    HAVING COUNT(m.id) > 0
  ) t;

  RETURN jsonb_build_object('channels', channels_json, 'dms', dms_json);
END;
$$;
