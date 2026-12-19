-- Pass 27: presence was readable for any user id by any signed-in caller.
-- Public preview already forces members offline; opening a profile still
-- returned live status. Limit presence to self, accepted friends, shared
-- servers, and shared DM conversations. Blocks and Invisible stay hidden.

CREATE OR REPLACE FUNCTION private.can_view_presence(p_viewer uuid, p_target uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p_viewer IS NOT NULL
    AND p_target IS NOT NULL
    AND (
      p_viewer = p_target
      OR EXISTS (
        SELECT 1
        FROM public.friends f
        WHERE f.status = 'accepted'
          AND (
            (f.user_id = p_viewer AND f.friend_id = p_target)
            OR (f.friend_id = p_viewer AND f.user_id = p_target)
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public.server_members mine
        JOIN public.server_members theirs
          ON theirs.server_id = mine.server_id
        WHERE mine.user_id = p_viewer
          AND theirs.user_id = p_target
      )
      OR EXISTS (
        SELECT 1
        FROM public.dm_participants mine
        JOIN public.dm_participants theirs
          ON theirs.conversation_id = mine.conversation_id
        WHERE mine.user_id = p_viewer
          AND theirs.user_id = p_target
      )
    );
$$;

REVOKE ALL ON FUNCTION private.can_view_presence(uuid, uuid) FROM PUBLIC, anon, authenticated;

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
      WHEN p.id = auth.uid() THEN p.status
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN 'offline'
      ELSE p.status
    END AS status,
    CASE
      WHEN p.id = auth.uid() THEN p.status_text
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.status_text
    END AS status_text,
    CASE
      WHEN p.id = auth.uid() THEN p.last_seen_at
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.last_seen_at
    END AS last_seen_at,
    CASE
      WHEN p.id = auth.uid() THEN p.manual_status
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.manual_status
    END AS manual_status,
    CASE
      WHEN p.id = auth.uid() THEN p.manual_status_expires_at
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.manual_status_expires_at
    END AS manual_status_expires_at,
    CASE
      WHEN p.id = auth.uid() THEN p.status_text_expires_at
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        THEN NULL
      ELSE p.status_text_expires_at
    END AS status_text_expires_at
  FROM public.profiles p
  WHERE auth.uid() IS NOT NULL
    AND p.id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]));
$$;

REVOKE ALL ON FUNCTION public.get_profile_presence(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_presence(uuid[]) TO authenticated;
