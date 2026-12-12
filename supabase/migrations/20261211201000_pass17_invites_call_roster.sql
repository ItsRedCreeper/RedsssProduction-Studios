-- Pass 17 follow-up: invite code leak, call roster block gates.

-- CREATE_INVITES holders only need the permanent server link (modal dedupe).
-- Limited / channel-targeted codes stay creator + manage/owner only.
DROP POLICY IF EXISTS "Invite creators can view server invites" ON public.invites;
CREATE POLICY "Invite creators can view server invites"
ON public.invites
FOR SELECT
TO authenticated
USING (
  private.has_server_permission(server_id, 'CREATE_INVITES')
  AND COALESCE(is_permanent, false) = true
);

-- 1:1 call roster: blocked/ignored peers cannot take a seat or bump flags.
DROP POLICY IF EXISTS "dm_call_participants_insert" ON public.dm_call_participants;
CREATE POLICY "dm_call_participants_insert"
ON public.dm_call_participants
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND EXISTS (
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
    OR NOT public.dm_conversation_peer_blocked_or_ignored(
      dm_call_participants.conversation_id
    )
  )
);

DROP POLICY IF EXISTS "dm_call_participants_update" ON public.dm_call_participants;
CREATE POLICY "dm_call_participants_update"
ON public.dm_call_participants
FOR UPDATE
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND EXISTS (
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
    OR NOT public.dm_conversation_peer_blocked_or_ignored(
      dm_call_participants.conversation_id
    )
  )
)
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND EXISTS (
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
    OR NOT public.dm_conversation_peer_blocked_or_ignored(
      dm_call_participants.conversation_id
    )
  )
);

DROP POLICY IF EXISTS "dm_call_sessions_update" ON public.dm_call_sessions;
CREATE POLICY "dm_call_sessions_update"
ON public.dm_call_sessions
FOR UPDATE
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
    OR NOT public.dm_conversation_peer_blocked_or_ignored(
      dm_call_sessions.conversation_id
    )
  )
)
WITH CHECK (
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
    OR NOT public.dm_conversation_peer_blocked_or_ignored(
      dm_call_sessions.conversation_id
    )
  )
);
