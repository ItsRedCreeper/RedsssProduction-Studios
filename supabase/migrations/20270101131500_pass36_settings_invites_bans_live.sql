-- Pass 36: keep the usable permanent invite, and publish bans/invites for settings live reload.

DROP POLICY IF EXISTS "Owners can delete invites" ON public.invites;
CREATE POLICY "Owners can delete invites"
  ON public.invites
  FOR DELETE
  TO authenticated
  USING (
    NOT (
      COALESCE(is_permanent, false)
      AND max_uses IS NULL
      AND expires_at IS NULL
    )
    AND (
      (
        creator_id = (SELECT auth.uid())
        AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
      )
      OR EXISTS (
        SELECT 1
        FROM public.servers s
        WHERE s.id = invites.server_id
          AND s.owner_id = (SELECT auth.uid())
      )
      OR (
        (
          private.has_server_permission(server_id, 'MANAGE_SERVER')
          OR private.has_server_permission(server_id, 'ADMINISTRATOR')
        )
        AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
      )
    )
  );

ALTER TABLE public.server_bans REPLICA IDENTITY FULL;
ALTER TABLE public.invites REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'server_bans'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.server_bans;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'invites'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.invites;
  END IF;
END $$;
