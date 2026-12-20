-- Archiving a thread already blocks new replies unless the actor can manage
-- messages. Votes, reactions, and edits still went through on archived threads.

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
    RETURN false;
  END IF;
  SELECT COALESCE(t.archived, false), t.server_id
    INTO v_archived, v_server
  FROM public.channel_threads t
  WHERE t.id = v_thread;
  IF NOT COALESCE(v_archived, false) THEN
    RETURN false;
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

REVOKE ALL ON FUNCTION private.message_thread_write_locked(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.message_thread_write_locked(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "poll_votes_insert" ON public.poll_votes;
CREATE POLICY "poll_votes_insert" ON public.poll_votes
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = poll_votes.message_id
        AND m.message_kind = 'poll'
        AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
        AND private.has_channel_permission(m.channel_id, 'SEND_MESSAGES')
        AND (
          private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= (now() - interval '1 minute')
        )
        AND NOT private.viewer_hides_author(m.user_id)
        AND NOT private.message_thread_write_locked(m.id)
    )
  );

DROP POLICY IF EXISTS "Members can add reactions" ON public.message_reactions;
CREATE POLICY "Members can add reactions" ON public.message_reactions
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = message_reactions.message_id
        AND private.has_channel_permission(m.channel_id, 'ADD_REACTIONS')
        AND NOT private.viewer_hides_author(m.user_id)
        AND NOT private.message_thread_write_locked(m.id)
    )
  );

DROP POLICY IF EXISTS "Authors or managers can update messages" ON public.messages;
CREATE POLICY "Authors or managers can update messages" ON public.messages
  FOR UPDATE TO authenticated
  USING (
    (
      (SELECT auth.uid()) = user_id
      AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
    )
    OR private.has_channel_permission(channel_id, 'MANAGE_MESSAGES')
  )
  WITH CHECK (
    (
      (
        (SELECT auth.uid()) = user_id
        AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
      )
      OR private.has_channel_permission(channel_id, 'MANAGE_MESSAGES')
    )
    AND NOT private.message_thread_write_locked(id)
  );
