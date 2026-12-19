-- Pass 22: Freeze message/DM id and channel_threads immutable columns (preserving
-- starter_message_id ON DELETE SET NULL), allow service-role & FK-cleanup in
-- enforce_dm_message_immutable, and reject NULL/short keys in heartbeat_account_session.

CREATE OR REPLACE FUNCTION public.enforce_message_immutable_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Cannot change message id';
  END IF;
  IF NEW.channel_id IS DISTINCT FROM OLD.channel_id THEN
    RAISE EXCEPTION 'Cannot move a message to another channel';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Cannot change message author';
  END IF;
  IF NEW.is_system IS DISTINCT FROM OLD.is_system THEN
    RAISE EXCEPTION 'Cannot change system flag';
  END IF;
  IF NEW.message_kind IS DISTINCT FROM OLD.message_kind THEN
    RAISE EXCEPTION 'Cannot change message kind';
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot change message timestamp';
  END IF;
  IF NEW.thread_id IS DISTINCT FROM OLD.thread_id THEN
    RAISE EXCEPTION 'Cannot move a message between thread and channel';
  END IF;
  IF NEW.forwarded_from IS DISTINCT FROM OLD.forwarded_from THEN
    RAISE EXCEPTION 'Cannot change forward metadata';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_dm_message_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot move or backdate a DM message';
  END IF;

  -- Allow FK ON DELETE SET NULL cleanup (including service-role user deletion).
  IF NEW.reply_to_id IS NULL AND OLD.reply_to_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.dm_messages m WHERE m.id = OLD.reply_to_id)
     AND NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.is_system IS NOT DISTINCT FROM OLD.is_system
     AND NEW.pinned IS NOT DISTINCT FROM OLD.pinned THEN
    RETURN NEW;
  END IF;

  IF NEW.is_system IS DISTINCT FROM OLD.is_system AND COALESCE(NEW.is_system, false) THEN
    IF current_setting('app.system_message', true) IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Cannot forge system DM messages';
    END IF;
  END IF;
  IF COALESCE(OLD.is_system, false)
     AND current_setting('app.system_message', true) IS DISTINCT FROM '1'
     AND (
       NEW.content IS DISTINCT FROM OLD.content
       OR NEW.attachments IS DISTINCT FROM OLD.attachments
       OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
       OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
       OR NEW.is_system IS DISTINCT FROM OLD.is_system
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     ) THEN
    RAISE EXCEPTION 'System DM messages are immutable';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_dm_participant(NEW.conversation_id) THEN
    RAISE EXCEPTION 'Not a DM participant';
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url THEN
    NEW.edited_at := now();
  ELSE
    NEW.edited_at := OLD.edited_at;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_thread_channel_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.channel_id IS DISTINCT FROM OLD.channel_id
     OR NEW.server_id IS DISTINCT FROM OLD.server_id
     OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot modify immutable thread fields';
  END IF;
  IF NEW.starter_message_id IS DISTINCT FROM OLD.starter_message_id THEN
    -- Allow FK ON DELETE SET NULL when the starter message was deleted.
    IF NOT (
      NEW.starter_message_id IS NULL
      AND OLD.starter_message_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.id = OLD.starter_message_id)
    ) THEN
      RAISE EXCEPTION 'Cannot repoint a thread starter message';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.heartbeat_account_session(p_session_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  existing public.account_active_sessions%rowtype;
begin
  if uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  if p_session_key is null or length(trim(p_session_key)) < 8 then
    return jsonb_build_object('ok', false, 'error', 'invalid_session_key');
  end if;

  select * into existing
  from public.account_active_sessions
  where user_id = uid
  for update;

  if not found then
    insert into public.account_active_sessions (user_id, session_key, updated_at)
    values (uid, p_session_key, now());
    return jsonb_build_object('ok', true);
  end if;

  if existing.session_key is distinct from p_session_key then
    return jsonb_build_object('ok', false, 'error', 'already_in_use');
  end if;

  update public.account_active_sessions
  set updated_at = now()
  where user_id = uid;

  return jsonb_build_object('ok', true);
end;
$function$;
