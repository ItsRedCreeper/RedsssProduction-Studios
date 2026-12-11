-- Friend activity reads must not expose DM partners or private server names
-- that the viewer is not allowed to see. Serve redacted rows through a
-- definer function, and keep direct SELECT on the caller's own row only.

DROP POLICY IF EXISTS "user_activity_select_self_or_friends" ON public.user_activity;
DROP POLICY IF EXISTS "user_activity_select_own" ON public.user_activity;
CREATE POLICY "user_activity_select_own"
ON public.user_activity
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.get_user_activities(p_user_ids uuid[])
RETURNS TABLE (
  user_id uuid,
  activity_type text,
  context_id text,
  context_name text,
  context_extra text,
  is_public_context boolean,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    a.user_id,
    a.activity_type,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_id
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(a.is_public_context, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id::text = a.context_id
          )
        ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_id
    END AS context_id,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_name
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_name
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(a.is_public_context, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id::text = a.context_id
          )
        ) THEN a.context_name
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_name
    END AS context_name,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_extra
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_extra
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(a.is_public_context, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id::text = a.context_id
          )
        ) THEN a.context_extra
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_extra
    END AS context_extra,
    a.is_public_context,
    a.updated_at
  FROM public.user_activity a
  WHERE auth.uid() IS NOT NULL
    AND a.user_id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]))
    AND (
      a.user_id = auth.uid()
      OR (
        EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND (
              (f.user_id = auth.uid() AND f.friend_id = a.user_id)
              OR (f.friend_id = auth.uid() AND f.user_id = a.user_id)
            )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.ignored_users iu
          WHERE (iu.ignorer_id = auth.uid() AND iu.ignored_id = a.user_id)
             OR (iu.ignorer_id = a.user_id AND iu.ignored_id = auth.uid())
        )
        AND NOT private.users_are_blocked(auth.uid(), a.user_id)
      )
    );
$$;

REVOKE ALL ON FUNCTION public.get_user_activities(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_activities(uuid[]) TO authenticated;
