-- Pass 16 follow-up: inside FROM servers s, unqualified `name` binds to s.name.
-- Always qualify storage object paths as objects.name.

DROP POLICY IF EXISTS "server_emojis_read_visible" ON storage.objects;
CREATE POLICY "server_emojis_read_visible"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'server-emojis'
  AND EXISTS (
    SELECT 1
    FROM public.servers s
    WHERE s.id::text = (storage.foldername(objects.name))[1]
      AND (
        s.is_public = true
        OR EXISTS (
          SELECT 1
          FROM public.server_members sm
          WHERE sm.server_id = s.id
            AND sm.user_id = (SELECT auth.uid())
        )
      )
  )
);

DROP POLICY IF EXISTS "server_icons_read_visible" ON storage.objects;
CREATE POLICY "server_icons_read_visible"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'server-icons'
  AND EXISTS (
    SELECT 1
    FROM public.servers s
    WHERE s.id::text = (storage.foldername(objects.name))[1]
      AND (
        s.is_public = true
        OR EXISTS (
          SELECT 1
          FROM public.server_members sm
          WHERE sm.server_id = s.id
            AND sm.user_id = (SELECT auth.uid())
        )
      )
  )
);

DROP POLICY IF EXISTS "server_emojis_manage_upload" ON storage.objects;
CREATE POLICY "server_emojis_manage_upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

DROP POLICY IF EXISTS "server_emojis_manage_update" ON storage.objects;
CREATE POLICY "server_emojis_manage_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
)
WITH CHECK (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

DROP POLICY IF EXISTS "server_emojis_manage_delete" ON storage.objects;
CREATE POLICY "server_emojis_manage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'server-emojis'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_EMOJIS'
    )
  )
);

DROP POLICY IF EXISTS "server_icons_manage_upload" ON storage.objects;
CREATE POLICY "server_icons_manage_upload"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);

DROP POLICY IF EXISTS "server_icons_manage_update" ON storage.objects;
CREATE POLICY "server_icons_manage_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
)
WITH CHECK (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);

DROP POLICY IF EXISTS "server_icons_manage_delete" ON storage.objects;
CREATE POLICY "server_icons_manage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'server-icons'
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id::text = (storage.foldername(objects.name))[1]
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(
      ((storage.foldername(objects.name))[1])::uuid,
      'MANAGE_SERVER'
    )
  )
);
