-- Pass 36: own channel read cursors must not reveal channels the member cannot view.

DROP POLICY IF EXISTS "Users manage own reads" ON public.user_channel_reads;
CREATE POLICY "Users manage own reads"
  ON public.user_channel_reads
  FOR ALL
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.channels c
      WHERE c.id = channel_id
        AND private.is_server_member(c.server_id)
        AND private.has_channel_permission(c.id, 'VIEW_CHANNEL')
    )
  )
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.channels c
      WHERE c.id = channel_id
        AND private.is_server_member(c.server_id)
        AND private.has_channel_permission(c.id, 'VIEW_CHANNEL')
    )
  );
