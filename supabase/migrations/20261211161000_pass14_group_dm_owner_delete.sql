-- Pass 14: allow group DM owners to delete a conversation they just created
-- when participant insert fails (orphan cleanup in CreateGroupDmModal).

DROP POLICY IF EXISTS "Owners can delete own group conversations" ON public.dm_conversations;
CREATE POLICY "Owners can delete own group conversations"
  ON public.dm_conversations
  FOR DELETE
  TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    AND COALESCE(is_group, false) = true
  );
