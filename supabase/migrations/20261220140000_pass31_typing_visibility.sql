-- Typing rows were readable by anyone who could view the channel or
-- participate in the DM. Message reads already hide blocked and ignored
-- authors, and 1:1 DMs hide the conversation after a block or ignore.
-- Match that visibility on typing SELECT.

DROP POLICY IF EXISTS "typing_states_select" ON public.typing_states;
CREATE POLICY "typing_states_select"
ON public.typing_states
FOR SELECT
TO authenticated
USING (
  (NOT pending_google_email_link())
  AND (NOT private.viewer_hides_author(user_id))
  AND (
    (
      channel_id IS NOT NULL
      AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
    )
    OR (
      conversation_id IS NOT NULL
      AND is_dm_participant(conversation_id)
      AND (
        EXISTS (
          SELECT 1
          FROM public.dm_conversations d
          WHERE d.id = typing_states.conversation_id
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(conversation_id)
      )
    )
  )
);
