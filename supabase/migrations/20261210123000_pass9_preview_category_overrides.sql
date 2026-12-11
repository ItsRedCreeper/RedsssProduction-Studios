-- Preview guests should not receive category permission overrides.
CREATE OR REPLACE FUNCTION public.get_public_server_preview(p_server_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server public.servers%ROWTYPE;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = p_server_id
    AND s.is_public = true;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'server', to_jsonb(v_server),
    'channels', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(c) - 'permission_overrides') || jsonb_build_object('permission_overrides', '{}'::jsonb)
        ORDER BY c.position, c.name
      )
      FROM public.channels c
      WHERE c.server_id = p_server_id
        AND private.preview_guest_can_view_channel(c.id)
    ), '[]'::jsonb),
    'categories', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(cat) - 'permission_overrides') || jsonb_build_object('permission_overrides', '{}'::jsonb)
        ORDER BY cat.position, cat.name
      )
      FROM public.channel_categories cat
      WHERE cat.server_id = p_server_id
        AND EXISTS (
          SELECT 1 FROM public.channels c
          WHERE c.server_id = p_server_id
            AND c.category_id = cat.id
            AND private.preview_guest_can_view_channel(c.id)
        )
    ), '[]'::jsonb),
    'members', COALESCE((
      SELECT jsonb_agg(m ORDER BY m.joined_at)
      FROM (
        SELECT
          sm.user_id,
          sm.nickname,
          sm.joined_at,
          COALESCE(p.username, 'Unknown') AS username,
          p.avatar_url,
          CASE
            WHEN COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd') THEN p.status
            ELSE 'offline'
          END AS status
        FROM public.server_members sm
        LEFT JOIN public.profiles p ON p.id = sm.user_id
        WHERE sm.server_id = p_server_id
        ORDER BY sm.joined_at
        LIMIT 40
      ) m
    ), '[]'::jsonb),
    'member_count', (
      SELECT COUNT(*)::int
      FROM public.server_members sm
      WHERE sm.server_id = p_server_id
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;
