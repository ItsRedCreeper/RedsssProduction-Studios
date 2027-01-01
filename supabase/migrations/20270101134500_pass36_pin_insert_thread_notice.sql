-- Pass 36: channel inserts honor the 250-pin cap, and thread pin notices stay in the thread.

CREATE OR REPLACE FUNCTION public.enforce_message_insert_defaults()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_owner boolean := false;
BEGIN
  NEW.created_at := now();
  NEW.edited_at := NULL;

  IF NEW.content IS NOT NULL AND char_length(NEW.content) > 4000 THEN
    RAISE EXCEPTION 'Message is too long';
  END IF;

  IF COALESCE(NEW.pinned, false) THEN
    IF TG_TABLE_NAME = 'dm_messages' THEN
      NEW.pinned := false;
    ELSE
      SELECT EXISTS (
        SELECT 1
        FROM public.channels c
        JOIN public.servers s ON s.id = c.server_id
        WHERE c.id = NEW.channel_id AND s.owner_id = v_uid
      ) INTO v_owner;

      IF v_uid IS NULL
         OR (
           NOT v_owner
           AND NOT private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES')
         ) THEN
        RAISE EXCEPTION 'Missing permission to pin messages';
      END IF;

      PERFORM 1 FROM public.channels c WHERE c.id = NEW.channel_id FOR UPDATE;
      IF (
        SELECT count(*)
        FROM public.messages m
        WHERE m.channel_id = NEW.channel_id
          AND m.pinned
      ) >= 250 THEN
        RAISE EXCEPTION 'This channel already has 250 pinned messages.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_message_no_client_system()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
     AND COALESCE(NEW.message_kind, 'text') IN ('text', 'default')
     AND NEW.attachment_url IS NULL
     AND COALESCE(NEW.attachments, '[]'::jsonb) = '[]'::jsonb
     AND NEW.poll IS NULL
     AND (
       (
         NEW.thread_id IS NULL
         AND NEW.content = COALESCE(v_username, 'Someone') || ' pinned a message to this channel.'
       )
       OR (
         NEW.thread_id IS NOT NULL
         AND NEW.content = COALESCE(v_username, 'Someone') || ' pinned a message to this thread.'
       )
     )
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Cannot forge system messages';
END;
$function$;
