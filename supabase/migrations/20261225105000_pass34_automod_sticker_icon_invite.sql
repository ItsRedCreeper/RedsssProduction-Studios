-- AutoMod still missed default-ignorable fillers. Sticker paths could store
-- GIF bytes under PNG/WebP names. Icon GIF checks ignored ?v=. Timed-out
-- creators could still delete their invites.

CREATE OR REPLACE FUNCTION private.automod_normalize(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO ''
AS $$
DECLARE
  v text;
  v_out text := '';
  v_cp integer;
  i integer;
  n integer;
BEGIN
  v := lower(normalize(COALESCE(p_text, ''), NFKC));
  n := char_length(v);
  FOR i IN 1..n LOOP
    v_cp := ascii(substr(v, i, 1));
    IF v_cp = 173
       OR v_cp = 847
       OR (v_cp BETWEEN 1536 AND 1541)
       OR v_cp = 1564
       OR v_cp = 1757
       OR v_cp = 1807
       OR v_cp IN (2192, 2193)
       OR v_cp = 2274
       OR v_cp = 4447
       OR v_cp = 4448
       OR v_cp = 6158
       OR (v_cp BETWEEN 8203 AND 8207)
       OR (v_cp BETWEEN 8234 AND 8238)
       OR (v_cp BETWEEN 8288 AND 8292)
       OR (v_cp BETWEEN 8294 AND 8303)
       OR v_cp = 12644
       OR (v_cp BETWEEN 65024 AND 65039)
       OR v_cp = 65279
       OR v_cp = 65440
       OR (v_cp BETWEEN 65529 AND 65531)
       OR v_cp IN (69821, 69837)
       OR (v_cp BETWEEN 78896 AND 78911)
       OR (v_cp BETWEEN 113824 AND 113827)
       OR (v_cp BETWEEN 119155 AND 119162)
       OR v_cp = 917505
       OR (v_cp BETWEEN 917536 AND 917631)
    THEN
      CONTINUE;
    END IF;
    v_out := v_out || substr(v, i, 1);
  END LOOP;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION private.automod_normalize(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.server_asset_url_allowed(
  p_url text,
  p_server_id uuid,
  p_bucket text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT
    p_url IS NULL
    OR (
      p_server_id IS NOT NULL
      AND p_bucket IN ('server-icons', 'server-emojis')
      AND (
        p_bucket <> 'server-icons'
        OR (
          split_part(split_part(p_url, '#', 1), '?', 1) ~ (
            '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/(public|sign|authenticated)/server-icons/'
            || p_server_id::text
            || '/icon\.(png|jpg|jpeg|webp)$'
          )
          AND (
            position('?' in p_url) = 0
            OR p_url ~ (
              '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/(public|sign|authenticated)/server-icons/'
              || p_server_id::text
              || '/icon\.(png|jpg|jpeg|webp)\?v=[0-9]+$'
            )
          )
          AND position('#' in p_url) = 0
        )
      )
      AND p_url ~ (
        '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/(public|sign|authenticated)/'
        || p_bucket
        || '/'
        || p_server_id::text
        || '/[^[:space:]]+$'
      )
    );
$$;

DROP POLICY IF EXISTS server_emojis_manage_upload ON storage.objects;
CREATE POLICY server_emojis_manage_upload
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'server-emojis'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_EMOJIS')
    )
    AND (
      (storage.foldername(name))[2] IS DISTINCT FROM 'stickers'
      OR (
        lower(name) ~ '/stickers/[^/]+\.(png|webp)$'
        AND lower(COALESCE(metadata->>'mimetype', '')) IN ('image/png', 'image/webp')
      )
    )
  );

DROP POLICY IF EXISTS server_emojis_manage_update ON storage.objects;
CREATE POLICY server_emojis_manage_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'server-emojis'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_EMOJIS')
    )
  )
  WITH CHECK (
    bucket_id = 'server-emojis'
    AND NOT private.member_is_timed_out(((storage.foldername(name))[1])::uuid, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id::text = (storage.foldername(objects.name))[1]
          AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(((storage.foldername(name))[1])::uuid, 'MANAGE_EMOJIS')
    )
    AND (
      (storage.foldername(name))[2] IS DISTINCT FROM 'stickers'
      OR (
        lower(name) ~ '/stickers/[^/]+\.(png|webp)$'
        AND lower(COALESCE(metadata->>'mimetype', '')) IN ('image/png', 'image/webp')
      )
    )
  );

DROP POLICY IF EXISTS "Owners can delete invites" ON public.invites;
CREATE POLICY "Owners can delete invites" ON public.invites
  FOR DELETE TO authenticated
  USING (
    (
      creator_id = (SELECT auth.uid())
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
    OR EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = invites.server_id AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      (
        private.has_server_permission(server_id, 'MANAGE_SERVER')
        OR private.has_server_permission(server_id, 'ADMINISTRATOR')
      )
      AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    )
  );
