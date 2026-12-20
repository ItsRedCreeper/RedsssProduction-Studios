-- Pin UPDATE must honor the same 1:1 ignore gate as author edits.
-- DM unread must skip missed-call system rows.

DROP POLICY IF EXISTS "Participants can pin dm messages" ON public.dm_messages;
CREATE POLICY "Participants can pin dm messages"
ON public.dm_messages
FOR UPDATE
TO authenticated
USING (
  public.is_dm_participant(conversation_id)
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
  public.is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT public.dm_conversation_peer_blocked_or_ignored(conversation_id)
  )
);

CREATE OR REPLACE FUNCTION public.enforce_dm_pin_only_for_others()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.forwarded_from IS DISTINCT FROM OLD.forwarded_from THEN
    RAISE EXCEPTION 'Cannot change forward metadata';
  END IF;

  IF NEW.reply_to_id IS NULL AND OLD.reply_to_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.dm_messages m WHERE m.id = OLD.reply_to_id)
     AND NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.is_system IS NOT DISTINCT FROM OLD.is_system
     AND NEW.pinned IS NOT DISTINCT FROM OLD.pinned
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from THEN
    RETURN NEW;
  END IF;

  IF (SELECT auth.uid()) IS NOT DISTINCT FROM OLD.user_id THEN
    IF NEW.content IS DISTINCT FROM OLD.content
       OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
       OR NEW.attachments IS DISTINCT FROM OLD.attachments
       OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
       OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
       OR NEW.is_system IS DISTINCT FROM OLD.is_system THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.dm_conversations d
        WHERE d.id = NEW.conversation_id
          AND COALESCE(d.is_group, false) = true
      ) AND public.dm_conversation_peer_blocked_or_ignored(NEW.conversation_id) THEN
        RAISE EXCEPTION 'This conversation is not accepting messages.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
     OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     OR NEW.is_system IS DISTINCT FROM OLD.is_system
     OR NEW.forwarded_from IS DISTINCT FROM OLD.forwarded_from THEN
    RAISE EXCEPTION 'Only the author can edit a DM message';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_unread_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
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
     AND m.thread_id IS NULL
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

REVOKE ALL ON FUNCTION public.get_unread_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_summary() TO authenticated;
