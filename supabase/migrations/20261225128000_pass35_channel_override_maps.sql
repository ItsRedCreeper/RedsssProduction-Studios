-- Pass 35: synced child channels still exposed private category overwrite maps
-- through SELECT and realtime.

CREATE OR REPLACE FUNCTION private.redact_channel_view_overrides(
  p_map jsonb,
  p_server_id uuid,
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_val jsonb;
  v_keep boolean;
BEGIN
  IF p_map IS NULL OR jsonb_typeof(p_map) <> 'object' THEN
    RETURN '{}'::jsonb;
  END IF;
  FOR v_key, v_val IN SELECT * FROM jsonb_each(p_map)
  LOOP
    v_keep :=
      v_key = '@everyone'
      OR v_key = ('user:' || p_user_id::text)
      OR EXISTS (
        SELECT 1
        FROM public.member_roles mr
        WHERE mr.server_id = p_server_id
          AND mr.user_id = p_user_id
          AND mr.role_id::text = v_key
      )
      OR EXISTS (
        SELECT 1
        FROM public.roles r
        WHERE r.server_id = p_server_id
          AND r.is_default
          AND r.id::text = v_key
      );
    IF v_keep THEN
      v_out := v_out || jsonb_build_object(v_key, v_val);
    ELSIF jsonb_typeof(v_val) = 'object' THEN
      v_out := v_out || jsonb_build_object(v_key, v_val - 'VIEW_CHANNEL');
    END IF;
  END LOOP;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.redact_channel_view_overrides(jsonb, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_readable_channel_overrides(p_server_id uuid)
RETURNS TABLE(id uuid, permission_overrides jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    c.id,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = p_server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(p_server_id, 'ADMINISTRATOR')
      OR private.has_server_permission(p_server_id, 'MANAGE_ROLES')
      OR private.has_server_permission(p_server_id, 'MANAGE_CHANNELS')
      THEN COALESCE(c.permission_overrides, '{}'::jsonb)
      ELSE private.redact_channel_view_overrides(
        COALESCE(c.permission_overrides, '{}'::jsonb),
        p_server_id,
        (SELECT auth.uid())
      )
    END
  FROM public.channels c
  WHERE c.server_id = p_server_id
    AND (SELECT auth.uid()) IS NOT NULL
    AND private.is_server_member(p_server_id)
    AND private.has_channel_permission(c.id, 'VIEW_CHANNEL');
$function$;

REVOKE ALL ON FUNCTION public.list_readable_channel_overrides(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_readable_channel_overrides(uuid) TO authenticated;

REVOKE SELECT ON TABLE public.channels FROM anon, authenticated;
GRANT SELECT (
  id, server_id, name, type, category_id, topic, position,
  slowmode_seconds, nsfw, permissions_synced, created_at
) ON TABLE public.channels TO anon, authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS channels_id_server_id_idx
  ON public.channels (id, server_id);

ALTER TABLE public.channels
  REPLICA IDENTITY USING INDEX channels_id_server_id_idx;

ALTER PUBLICATION supabase_realtime DROP TABLE public.channels;
ALTER PUBLICATION supabase_realtime
  ADD TABLE public.channels (
    id, server_id, name, type, category_id, topic, position,
    slowmode_seconds, nsfw, permissions_synced, created_at
  );
