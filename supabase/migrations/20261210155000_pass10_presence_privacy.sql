-- Presence columns stay hidden from other signed-in users at the table.
-- Callers read them through get_profile_presence, which redacts either-side blocks.

REVOKE SELECT ON public.profiles FROM authenticated, anon;
GRANT SELECT (
  id,
  username,
  avatar_url,
  created_at,
  bio,
  banner_url,
  banner_color,
  profile_tags
) ON public.profiles TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.get_profile_presence(p_user_ids uuid[])
RETURNS TABLE (
  id uuid,
  status text,
  status_text text,
  last_seen_at timestamptz,
  manual_status text,
  manual_status_expires_at timestamptz,
  status_text_expires_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p.id,
    CASE
      WHEN p.id = auth.uid() OR NOT private.users_are_blocked(auth.uid(), p.id)
        THEN p.status
      ELSE 'offline'
    END AS status,
    CASE
      WHEN p.id = auth.uid() OR NOT private.users_are_blocked(auth.uid(), p.id)
        THEN p.status_text
      ELSE NULL
    END AS status_text,
    CASE
      WHEN p.id = auth.uid() OR NOT private.users_are_blocked(auth.uid(), p.id)
        THEN p.last_seen_at
      ELSE NULL
    END AS last_seen_at,
    CASE
      WHEN p.id = auth.uid() OR NOT private.users_are_blocked(auth.uid(), p.id)
        THEN p.manual_status
      ELSE 'offline'
    END AS manual_status,
    CASE
      WHEN p.id = auth.uid() OR NOT private.users_are_blocked(auth.uid(), p.id)
        THEN p.manual_status_expires_at
      ELSE NULL
    END AS manual_status_expires_at,
    CASE
      WHEN p.id = auth.uid() OR NOT private.users_are_blocked(auth.uid(), p.id)
        THEN p.status_text_expires_at
      ELSE NULL
    END AS status_text_expires_at
  FROM public.profiles p
  WHERE auth.uid() IS NOT NULL
    AND p.id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]));
$$;

REVOKE ALL ON FUNCTION public.get_profile_presence(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_presence(uuid[]) TO authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.profiles;
  END IF;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles (
    id,
    username,
    avatar_url,
    created_at,
    bio,
    banner_url,
    banner_color,
    profile_tags
  );
END $$;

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
            WHEN private.users_are_blocked(auth.uid(), sm.user_id) THEN 'offline'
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
