-- Ensure DM last-message RPC respects invoker RLS (blocked 1:1 / authors).
CREATE OR REPLACE FUNCTION public.get_dm_last_messages(convo_ids uuid[])
RETURNS TABLE(conversation_id uuid, content text, created_at timestamp with time zone, user_id uuid)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
  SELECT DISTINCT ON (m.conversation_id)
    m.conversation_id,
    m.content,
    m.created_at,
    m.user_id
  FROM public.dm_messages m
  WHERE m.conversation_id = ANY(convo_ids)
  ORDER BY m.conversation_id, m.created_at DESC;
$$;
