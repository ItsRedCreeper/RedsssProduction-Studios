-- Hide starter IDs from table SELECT/Realtime, align starter visibility with
-- message reads, lock archived starters/replies, and allow replies to starters.

REVOKE SELECT (starter_message_id) ON TABLE public.channel_threads FROM authenticated;
REVOKE SELECT (starter_message_id) ON TABLE public.channel_threads FROM anon;

ALTER PUBLICATION supabase_realtime DROP TABLE public.channel_threads;
ALTER PUBLICATION supabase_realtime ADD TABLE public.channel_threads (
  id,
  channel_id,
  server_id,
  creator_id,
  archived,
  created_at
);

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
          AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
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
          AND private.viewer_can_read_channel_author(m.channel_id, m.user_id)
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

CREATE OR REPLACE FUNCTION private.message_thread_write_locked(p_message_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_thread uuid;
  v_channel uuid;
  v_server uuid;
  v_archived boolean;
BEGIN
  IF v_uid IS NULL OR p_message_id IS NULL THEN
    RETURN true;
  END IF;
  SELECT m.thread_id, m.channel_id
    INTO v_thread, v_channel
  FROM public.messages m
  WHERE m.id = p_message_id;
  IF v_thread IS NULL THEN
    SELECT t.id, COALESCE(t.archived, false), t.server_id
      INTO v_thread, v_archived, v_server
    FROM public.channel_threads t
    WHERE t.starter_message_id = p_message_id
    LIMIT 1;
    IF v_thread IS NULL OR NOT COALESCE(v_archived, false) THEN
      RETURN false;
    END IF;
  ELSE
    SELECT COALESCE(t.archived, false), t.server_id
      INTO v_archived, v_server
    FROM public.channel_threads t
    WHERE t.id = v_thread;
    IF NOT COALESCE(v_archived, false) THEN
      RETURN false;
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server AND s.owner_id = v_uid
  ) THEN
    RETURN false;
  END IF;
  IF private.has_channel_permission_for(v_uid, v_channel, 'MANAGE_MESSAGES') THEN
    RETURN false;
  END IF;
  RETURN true;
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
    AND NOT private.message_thread_write_locked(id)
  );

DROP POLICY IF EXISTS "Users can remove own reactions" ON public.message_reactions;
CREATE POLICY "Users can remove own reactions"
  ON public.message_reactions
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = message_reactions.message_id
        AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
        AND NOT private.message_thread_write_locked(m.id)
    )
  );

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
      AND (
        p.thread_id IS NOT DISTINCT FROM NEW.thread_id
        OR (
          NEW.thread_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.channel_threads t
            WHERE t.id = NEW.thread_id
              AND t.starter_message_id = p.id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'Reply must reference a message in the same channel';
  END IF;
  RETURN NEW;
END;
$$;
