-- Preview guests cannot read message_reactions. Return the same visible rows
-- the public message RPC would allow, without hidden authors.

CREATE OR REPLACE FUNCTION public.get_public_message_reactions(p_message_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_ids uuid[];
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT coalesce(array_agg(id), ARRAY[]::uuid[])
  INTO v_ids
  FROM (
    SELECT DISTINCT unnest(coalesce(p_message_ids, ARRAY[]::uuid[])) AS id
    LIMIT 100
  ) s;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'message_id', r.message_id,
    'user_id', r.user_id,
    'emoji', r.emoji,
    'created_at', r.created_at
  )), '[]'::jsonb)
  INTO v_rows
  FROM public.message_reactions r
  JOIN public.messages m ON m.id = r.message_id
  JOIN public.channels c ON c.id = m.channel_id
  WHERE r.message_id = ANY (v_ids)
    AND m.thread_id IS NULL
    AND NOT private.viewer_hides_author(m.user_id)
    AND NOT private.viewer_hides_author(r.user_id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.server_bans b
      WHERE b.server_id = c.server_id
        AND b.user_id = auth.uid()
        AND (b.expires_at IS NULL OR b.expires_at > now())
    )
    AND (
      CASE
        WHEN private.is_server_member(c.server_id) THEN
          private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
          AND (
            private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
        ELSE
          private.preview_guest_can_view_channel(m.channel_id)
          AND (
            NOT private.channel_history_hidden_from_everyone(m.channel_id)
            OR m.created_at >= now() - interval '1 minute'
          )
      END
    );

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_message_reactions(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_message_reactions(uuid[]) TO authenticated;
