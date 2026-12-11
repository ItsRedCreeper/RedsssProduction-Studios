-- Pass 13: hide voice seats across a block, matching presence hiding.

DROP POLICY IF EXISTS "Members can view voice states" ON public.voice_states;
CREATE POLICY "Members can view voice states"
ON public.voice_states
FOR SELECT
USING (
  ((SELECT auth.uid()) = user_id)
  OR (
    private.is_server_member(server_id)
    AND (
      private.has_server_permission(server_id, 'ADMINISTRATOR')
      OR private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
    )
    AND NOT private.users_are_blocked((SELECT auth.uid()), user_id)
  )
);
