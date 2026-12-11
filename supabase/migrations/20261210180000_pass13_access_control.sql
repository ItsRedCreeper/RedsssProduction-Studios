-- Pass 13: keep timeout times out of realtime, hide preview presence,
-- reserve the reports-owner username, and stop unread summaries from
-- naming a blocked group member.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'server_members'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.server_members;
  END IF;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.server_members (
    server_id,
    user_id,
    role_id,
    joined_at,
    nickname
  );
END $$;

CREATE OR REPLACE FUNCTION public.get_public_channel_messages(
  p_channel_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamp with time zone DEFAULT NULL::timestamp with time zone
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_limit integer;
  v_rows jsonb;
  v_member boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT private.preview_guest_can_view_channel(p_channel_id) THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT private.is_server_member(c.server_id)
    INTO v_member
  FROM public.channels c
  WHERE c.id = p_channel_id;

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
          WHEN COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd') THEN p.status
          ELSE 'offline'
        END
      ) AS profiles
    FROM public.messages m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    WHERE m.channel_id = p_channel_id
      AND m.thread_id IS NULL
      AND NOT private.viewer_hides_author(m.user_id)
      AND (p_before IS NULL OR m.created_at < p_before)
    ORDER BY m.created_at DESC
    LIMIT v_limit
  ) r;

  RETURN v_rows;
END;
$function$;

CREATE OR REPLACE FUNCTION private.reserve_reports_owner_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.username IS DISTINCT FROM 'Red Creeper' THEN
    RETURN NEW;
  END IF;
  IF NEW.id = '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.username := 'user_' || replace(NEW.id::text, '-', '');
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'That username is reserved';
END;
$function$;

DROP TRIGGER IF EXISTS trg_reserve_reports_owner_username ON public.profiles;
CREATE TRIGGER trg_reserve_reports_owner_username
BEFORE INSERT OR UPDATE OF username ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION private.reserve_reports_owner_username();

CREATE OR REPLACE FUNCTION public.get_unread_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
$function$;
