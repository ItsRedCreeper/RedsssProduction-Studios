-- Mutual-friend status must use the same redaction as get_profile_presence.
-- Reaction inserts also refuse messages whose author the viewer hides.

CREATE OR REPLACE FUNCTION public.get_mutual_friends(other_user_id uuid)
RETURNS TABLE(id uuid, username text, avatar_url text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH my_friends AS (
    SELECT CASE
      WHEN f.user_id = auth.uid() THEN f.friend_id
      ELSE f.user_id
    END AS friend_id
    FROM public.friends f
    WHERE f.status = 'accepted'
      AND (f.user_id = auth.uid() OR f.friend_id = auth.uid())
  ),
  their_friends AS (
    SELECT CASE
      WHEN f.user_id = other_user_id THEN f.friend_id
      ELSE f.user_id
    END AS friend_id
    FROM public.friends f
    WHERE f.status = 'accepted'
      AND (f.user_id = other_user_id OR f.friend_id = other_user_id)
  )
  SELECT
    p.id,
    p.username,
    p.avatar_url,
    CASE
      WHEN NOT private.can_view_presence(auth.uid(), p.id)
        OR private.users_are_blocked(auth.uid(), p.id)
        OR COALESCE(p.manual_status, '') = 'offline'
        OR COALESCE(p.status, 'offline') = 'offline'
        OR p.last_seen_at IS NULL
        OR p.last_seen_at <= now() - interval '2 minutes'
        THEN 'offline'
      ELSE p.status
    END AS status
  FROM my_friends m
  JOIN their_friends t ON t.friend_id = m.friend_id
  JOIN public.profiles p ON p.id = m.friend_id
  WHERE m.friend_id IS DISTINCT FROM auth.uid()
    AND m.friend_id IS DISTINCT FROM other_user_id
    AND auth.uid() IS NOT NULL
    AND other_user_id IS NOT NULL
    AND auth.uid() <> other_user_id
    AND NOT private.users_are_blocked(auth.uid(), other_user_id)
    AND NOT private.users_are_blocked(auth.uid(), m.friend_id)
    AND NOT private.users_are_blocked(other_user_id, m.friend_id)
    AND NOT private.users_are_ignored(auth.uid(), m.friend_id)
    AND NOT private.users_are_ignored(auth.uid(), other_user_id)
  ORDER BY p.username;
$$;

DROP POLICY IF EXISTS "Members can add reactions" ON public.message_reactions;
CREATE POLICY "Members can add reactions"
ON public.message_reactions
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = user_id
  AND EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = message_reactions.message_id
      AND private.has_channel_permission(m.channel_id, 'ADD_REACTIONS')
      AND NOT private.viewer_hides_author(m.user_id)
  )
);
