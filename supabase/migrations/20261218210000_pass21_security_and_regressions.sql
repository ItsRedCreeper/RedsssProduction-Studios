-- Pass 21: Fix ON DELETE SET NULL reply_to_id regression (messages & dm_messages),
-- scope cleanup_stale_dm_calls to caller's conversations with fixed 90s age,
-- server-stamp updated_at/joined_at/created_at on call/voice seats,
-- prevent client-forged edited_at, freeze @everyone role position = 0,
-- verify stored reply_to_id in notify_message_reply,
-- protect comment attachments in report_storage_delete,
-- allow non-admin category delete materialize bypass in enforce_channel_override_subset.

-- ---------------------------------------------------------------------------
-- 1) Fix H1: allow FK ON DELETE SET NULL on reply_to_id in messages & dm_messages,
--    and prevent client-forging edited_at when content/attachments didn't change.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_message_content_author_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- Allow FK ON DELETE SET NULL cleanup when the referenced parent message was deleted.
  IF NEW.reply_to_id IS NULL AND OLD.reply_to_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.id = OLD.reply_to_id)
     AND NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.poll IS NOT DISTINCT FROM OLD.poll
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from
     AND NEW.pinned IS NOT DISTINCT FROM OLD.pinned
     AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at
     AND NEW.is_system IS NOT DISTINCT FROM OLD.is_system THEN
    RETURN NEW;
  END IF;

  IF NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.poll IS NOT DISTINCT FROM OLD.poll
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from
     AND NEW.reply_to_id IS NOT DISTINCT FROM OLD.reply_to_id THEN
    -- Prevent forging/clearing edited_at without an actual content/attachment edit.
    NEW.edited_at := OLD.edited_at;
    RETURN NEW;
  END IF;

  IF OLD.forwarded_from IS NOT NULL OR COALESCE(OLD.is_system, false) THEN
    RAISE EXCEPTION 'Forwarded and system messages cannot be edited';
  END IF;

  IF v_uid IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Only the author can edit message content';
  END IF;
  IF NOT private.has_channel_permission_for(v_uid, OLD.channel_id, 'SEND_MESSAGES') THEN
    RAISE EXCEPTION 'missing send permission';
  END IF;
  IF private.member_is_timed_out(
    (SELECT c.server_id FROM public.channels c WHERE c.id = OLD.channel_id),
    v_uid
  ) THEN
    RAISE EXCEPTION 'timed out';
  END IF;

  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url THEN
    NEW.edited_at := now();
  ELSE
    NEW.edited_at := OLD.edited_at;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_dm_pin_only_for_others()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- Allow FK ON DELETE SET NULL cleanup when the referenced parent DM was deleted.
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

  IF (SELECT auth.uid()) IS NOT DISTINCT FROM OLD.user_id THEN
    RETURN NEW;
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
     OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     OR NEW.is_system IS DISTINCT FROM OLD.is_system THEN
    RAISE EXCEPTION 'Only the author can edit a DM message';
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
  IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot move or backdate a DM message';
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
       OR (
         NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
         AND NOT (
           NEW.reply_to_id IS NULL
           AND OLD.reply_to_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.dm_messages m WHERE m.id = OLD.reply_to_id)
         )
       )
     ) THEN
    RAISE EXCEPTION 'System DM messages are immutable';
  END IF;
  IF NOT public.is_dm_participant(NEW.conversation_id) THEN
    RAISE EXCEPTION 'Not a DM participant';
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url THEN
    NEW.edited_at := now();
  ELSE
    NEW.edited_at := OLD.edited_at;
  END IF;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2) Scope cleanup_stale_dm_calls to caller's visible DM conversations
--    and enforce a fixed 90-second threshold (ignore client-supplied age).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_stale_dm_calls(
  max_age interval DEFAULT interval '90 seconds'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_deleted integer := 0;
  v_cutoff timestamptz := timezone('utc', now()) - interval '90 seconds';
BEGIN
  IF v_uid IS NULL THEN
    -- Service/cron context: sweep globally.
    DELETE FROM public.dm_call_participants
    WHERE COALESCE(updated_at, joined_at) < v_cutoff;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;

    DELETE FROM public.dm_call_sessions s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.dm_call_participants cp
      WHERE cp.conversation_id = s.conversation_id
    )
    AND COALESCE(s.updated_at, s.created_at) < timezone('utc', now()) - interval '35 seconds';
    RETURN v_deleted;
  END IF;

  -- Authenticated caller: only sweep conversations they participate in.
  DELETE FROM public.dm_call_participants cp
  WHERE COALESCE(cp.updated_at, cp.joined_at) < v_cutoff
    AND EXISTS (
      SELECT 1 FROM public.dm_participants dp
      WHERE dp.conversation_id = cp.conversation_id
        AND dp.user_id = v_uid
        AND COALESCE(dp.hidden, false) = false
    );
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  DELETE FROM public.dm_call_sessions s
  WHERE NOT EXISTS (
    SELECT 1 FROM public.dm_call_participants cp
    WHERE cp.conversation_id = s.conversation_id
  )
  AND COALESCE(s.updated_at, s.created_at) < timezone('utc', now()) - interval '35 seconds'
  AND EXISTS (
    SELECT 1 FROM public.dm_participants dp
    WHERE dp.conversation_id = s.conversation_id
      AND dp.user_id = v_uid
      AND COALESCE(dp.hidden, false) = false
  );

  RETURN v_deleted;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3) Server-stamp timestamps on dm_call_participants, dm_call_sessions, voice_states
--    so clients cannot spoof updated_at = '2099-01-01' or suffer clock skew eviction.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.stamp_call_participant_timestamps()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.joined_at := timezone('utc', now());
  ELSE
    NEW.joined_at := OLD.joined_at;
  END IF;
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_dm_call_participant_timestamps ON public.dm_call_participants;
CREATE TRIGGER trg_stamp_dm_call_participant_timestamps
BEFORE INSERT OR UPDATE ON public.dm_call_participants
FOR EACH ROW EXECUTE FUNCTION private.stamp_call_participant_timestamps();

CREATE OR REPLACE FUNCTION private.stamp_call_session_timestamps()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := timezone('utc', now());
  ELSE
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_dm_call_session_timestamps ON public.dm_call_sessions;
CREATE TRIGGER trg_stamp_dm_call_session_timestamps
BEFORE INSERT OR UPDATE ON public.dm_call_sessions
FOR EACH ROW EXECUTE FUNCTION private.stamp_call_session_timestamps();

CREATE OR REPLACE FUNCTION private.stamp_voice_state_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_voice_state_updated_at ON public.voice_states;
CREATE TRIGGER trg_stamp_voice_state_updated_at
BEFORE INSERT OR UPDATE ON public.voice_states
FOR EACH ROW EXECUTE FUNCTION private.stamp_voice_state_updated_at();

-- ---------------------------------------------------------------------------
-- 4) Freeze @everyone role position at 0.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.protect_default_role_flag()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
begin
  if old.is_default and new.is_default is distinct from true then
    raise exception 'Cannot unset the @everyone role flag';
  end if;
  if new.is_default and not old.is_default then
    raise exception 'Cannot mark an additional role as default';
  end if;
  -- @everyone display and position are fixed.
  if old.is_default then
    new.name := '@everyone';
    new.color := '#99aab5';
    new.hoist := false;
    new.position := 0;
  end if;
  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 5) notify_message_reply: verify stored message.reply_to_id = p_reply_to_id.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_message_reply(
  p_message_id uuid,
  p_author_id uuid,
  p_reply_to_id uuid,
  p_content text,
  p_channel_id uuid DEFAULT NULL::uuid,
  p_conversation_id uuid DEFAULT NULL::uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_target uuid;
  v_author text;
  v_server_id uuid;
  v_server_name text;
  v_channel_name text;
  v_thread_id uuid;
  v_link text;
  v_title text;
  v_body text;
  v_meta jsonb;
  v_msg_channel uuid;
  v_msg_convo uuid;
  v_msg_reply uuid;
  v_stored text;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF p_reply_to_id IS NULL THEN
    RETURN;
  END IF;

  IF p_channel_id IS NOT NULL THEN
    SELECT m.user_id, m.channel_id, m.content, m.thread_id, m.reply_to_id
    INTO v_target, v_msg_channel, v_stored, v_thread_id, v_msg_reply
    FROM public.messages m
    WHERE m.id = p_message_id AND m.user_id = p_author_id;
    IF v_msg_channel IS DISTINCT FROM p_channel_id THEN
      RAISE EXCEPTION 'channel mismatch';
    END IF;
    IF v_msg_reply IS DISTINCT FROM p_reply_to_id THEN
      RETURN;
    END IF;
    SELECT m.user_id INTO v_target FROM public.messages m
    WHERE m.id = p_reply_to_id AND m.channel_id = p_channel_id;
    IF NOT private.has_channel_permission_for(p_author_id, p_channel_id, 'SEND_MESSAGES') THEN
      RAISE EXCEPTION 'missing send permission';
    END IF;
    p_content := COALESCE(v_stored, p_content);
  ELSIF p_conversation_id IS NOT NULL THEN
    IF NOT public.is_dm_participant(p_conversation_id) THEN
      RAISE EXCEPTION 'not a DM participant';
    END IF;
    SELECT m.user_id, m.conversation_id, m.content, m.reply_to_id
    INTO v_target, v_msg_convo, v_stored, v_msg_reply
    FROM public.dm_messages m
    WHERE m.id = p_message_id AND m.user_id = p_author_id;
    IF v_msg_convo IS DISTINCT FROM p_conversation_id THEN
      RAISE EXCEPTION 'conversation mismatch';
    END IF;
    IF v_msg_reply IS DISTINCT FROM p_reply_to_id THEN
      RETURN;
    END IF;
    SELECT m.user_id INTO v_target FROM public.dm_messages m
    WHERE m.id = p_reply_to_id AND m.conversation_id = p_conversation_id;
    p_content := COALESCE(v_stored, p_content);
  END IF;

  IF v_target IS NULL OR v_target = p_author_id THEN
    RETURN;
  END IF;
  IF public.are_users_blocked(p_author_id, v_target) THEN
    RETURN;
  END IF;
  IF public.are_users_ignored(p_author_id, v_target) THEN
    RETURN;
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = p_conversation_id
        AND p.user_id = v_target
        AND COALESCE(p.hidden, false) = true
    ) THEN
      RETURN;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = v_target
      AND n.type = 'reply'
      AND n.meta->>'message_id' = p_message_id::text
  ) THEN
    RETURN;
  END IF;

  SELECT username INTO v_author FROM public.profiles WHERE id = p_author_id;
  v_body := left(
    regexp_replace(
      regexp_replace(COALESCE(p_content, ''), '<a?:([A-Za-z0-9_]+):[0-9a-fA-F-]{36}>', ':\1:', 'g'),
      '<[^>]+>',
      '',
      'g'
    ),
    160
  );

  IF p_channel_id IS NOT NULL THEN
    IF NOT private.has_channel_permission_for(v_target, p_channel_id, 'VIEW_CHANNEL') THEN
      RETURN;
    END IF;

    SELECT c.server_id, c.name, s.name
      INTO v_server_id, v_channel_name, v_server_name
    FROM public.channels c
    JOIN public.servers s ON s.id = c.server_id
    WHERE c.id = p_channel_id;

    v_link := '/messenger/channels/' || v_server_id::text || '/' || p_channel_id::text
      || '?msg=' || p_message_id::text;
    IF v_thread_id IS NOT NULL THEN
      v_link := v_link || '&thread=' || v_thread_id::text;
    END IF;
    v_title := COALESCE(v_author, 'Someone') || ' replied to you in ' || COALESCE(v_server_name, 'a server');
    v_meta := jsonb_build_object(
      'message_id', p_message_id,
      'channel_id', p_channel_id,
      'server_id', v_server_id,
      'actor_id', p_author_id,
      'actor_name', v_author,
      'channel_name', v_channel_name,
      'server_name', v_server_name
    );
    IF v_thread_id IS NOT NULL THEN
      v_meta := v_meta || jsonb_build_object('thread_id', v_thread_id);
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, link, meta)
    VALUES (
      v_target,
      'reply',
      v_title,
      CASE
        WHEN v_channel_name IS NOT NULL THEN '#' || v_channel_name || ' · ' || COALESCE(v_body, '')
        ELSE v_body
      END,
      v_link,
      v_meta
    );
  ELSIF p_conversation_id IS NOT NULL THEN
    v_link := '/messenger/channels/@me/' || p_conversation_id::text
      || '?msg=' || p_message_id::text;
    v_title := COALESCE(v_author, 'Someone') || ' replied to you';
    INSERT INTO public.notifications (user_id, type, title, body, link, meta)
    VALUES (
      v_target,
      'reply',
      v_title,
      v_body,
      v_link,
      jsonb_build_object(
        'message_id', p_message_id,
        'conversation_id', p_conversation_id,
        'actor_id', p_author_id,
        'actor_name', v_author
      )
    );
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6) report_storage_delete: report author cannot delete others' comment files.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "report_storage_delete" ON storage.objects;
CREATE POLICY "report_storage_delete"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'report-attachments'
  AND (
    public.is_reports_owner()
    OR (
      (storage.foldername(objects.name))[2] IS DISTINCT FROM 'comments'
      AND EXISTS (
        SELECT 1 FROM public.reports r
        WHERE (r.id)::text = (storage.foldername(objects.name))[1]
          AND r.user_id = (SELECT auth.uid())
      )
    )
    OR (
      (storage.foldername(objects.name))[2] = 'comments'
      AND EXISTS (
        SELECT 1
        FROM public.report_comments c
        WHERE (c.id)::text = (storage.foldername(objects.name))[3]
          AND (c.report_id)::text = (storage.foldername(objects.name))[1]
          AND c.user_id = (SELECT auth.uid())
      )
    )
  )
);

-- ---------------------------------------------------------------------------
-- 7) Allow category-delete override materialization for non-admin MANAGE_CHANNELS.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_category_delete_materialize()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM set_config('app.category_materialize', '1', true);
  UPDATE public.channels c
  SET
    permission_overrides = COALESCE(OLD.permission_overrides, '{}'::jsonb),
    permissions_synced = false
  WHERE c.category_id = OLD.id
    AND COALESCE(c.permissions_synced, false);
  PERFORM set_config('app.category_materialize', '0', true);
  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_channel_override_subset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_overrides jsonb;
  v_entry text;
  v_perm text;
BEGIN
  IF v_uid IS NULL OR current_setting('app.category_materialize', true) = '1' THEN
    RETURN NEW;
  END IF;

  v_server_id := NEW.server_id;
  IF EXISTS (
    SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_uid
  ) THEN
    RETURN NEW;
  END IF;
  IF private.has_server_permission_for(v_server_id, v_uid, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
    RETURN NEW;
  END IF;

  v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);

  FOR v_entry IN SELECT jsonb_object_keys(v_overrides)
  LOOP
    FOR v_perm IN SELECT jsonb_object_keys(COALESCE(v_overrides -> v_entry, '{}'::jsonb))
    LOOP
      IF jsonb_typeof(v_overrides -> v_entry -> v_perm) IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Overwrite values must be JSON true/false (% / %)', v_entry, v_perm;
      END IF;
      IF private.jsonb_flag(v_overrides -> v_entry, v_perm)
         AND NOT private.has_server_permission_for(v_server_id, v_uid, v_perm) THEN
        RAISE EXCEPTION 'Cannot grant channel overwrite for %', v_perm;
      END IF;
    END LOOP;
  END LOOP;

  RETURN NEW;
END;
$function$;
