-- Pin notices insert with the table default message_kind 'default', but the
-- live trigger only accepted 'text'. Also reject non-system missed-call payloads
-- and return is_system from last-message previews.

CREATE OR REPLACE FUNCTION public.enforce_message_no_client_system()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_username text;
BEGIN
  IF NOT COALESCE(NEW.is_system, false) THEN
    IF NEW.content LIKE '[[missed_call]]|%'
       OR NEW.content LIKE '\_\_missed\_call\_\_|%' ESCAPE '\' THEN
      RAISE EXCEPTION 'Cannot forge missed-call messages';
    END IF;
    RETURN NEW;
  END IF;
  IF current_setting('app.system_message', true) = '1' THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(NULLIF(p.username, ''), 'Someone')
    INTO v_username
  FROM public.profiles p
  WHERE p.id = NEW.user_id;
  IF (
       private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES')
       OR private.has_channel_permission(NEW.channel_id, 'ADMINISTRATOR')
       OR EXISTS (
         SELECT 1 FROM public.servers s
         JOIN public.channels c ON c.server_id = s.id
         WHERE c.id = NEW.channel_id AND s.owner_id = NEW.user_id
       )
     )
     AND NEW.content = COALESCE(v_username, 'Someone') || ' pinned a message to this channel.'
     AND NEW.thread_id IS NULL
     AND COALESCE(NEW.message_kind, 'text') IN ('text', 'default')
     AND NEW.attachment_url IS NULL
     AND COALESCE(NEW.attachments, '[]'::jsonb) = '[]'::jsonb
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Cannot forge system messages';
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_dm_message_no_client_system()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF COALESCE(NEW.is_system, false)
     AND current_setting('app.system_message', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Cannot forge system DM messages';
  END IF;
  IF NOT COALESCE(NEW.is_system, false)
     AND (
       NEW.content LIKE '[[missed_call]]|%'
       OR NEW.content LIKE '\_\_missed\_call\_\_|%' ESCAPE '\'
     ) THEN
    RAISE EXCEPTION 'Cannot forge missed-call messages';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_no_client_system ON public.messages;
CREATE TRIGGER trg_enforce_message_no_client_system
BEFORE INSERT OR UPDATE OF content, is_system, message_kind
ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_no_client_system();

DROP TRIGGER IF EXISTS trg_enforce_dm_message_no_client_system ON public.dm_messages;
CREATE TRIGGER trg_enforce_dm_message_no_client_system
BEFORE INSERT OR UPDATE OF content, is_system
ON public.dm_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_dm_message_no_client_system();

DROP FUNCTION IF EXISTS public.get_dm_last_messages(uuid[]);
CREATE FUNCTION public.get_dm_last_messages(convo_ids uuid[])
RETURNS TABLE(
  conversation_id uuid,
  content text,
  created_at timestamp with time zone,
  user_id uuid,
  is_system boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $$
  SELECT DISTINCT ON (m.conversation_id)
    m.conversation_id,
    m.content,
    m.created_at,
    m.user_id,
    COALESCE(m.is_system, false)
  FROM public.dm_messages m
  WHERE m.conversation_id = ANY(convo_ids)
  ORDER BY m.conversation_id, m.created_at DESC;
$$;

REVOKE ALL ON FUNCTION public.get_dm_last_messages(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dm_last_messages(uuid[]) TO anon, authenticated, service_role;
