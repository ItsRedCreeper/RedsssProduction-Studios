-- Report votes could move between posts, created_at was client-writable,
-- reserved usernames accepted lookalikes, polls could be frozen or forwarded
-- as plain text, and Administrator grants left stored timeouts in place.

CREATE OR REPLACE FUNCTION public.report_votes_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.report_id IS DISTINCT FROM OLD.report_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot move a report vote';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS report_votes_guard_update ON public.report_votes;
CREATE TRIGGER report_votes_guard_update
  BEFORE UPDATE ON public.report_votes
  FOR EACH ROW
  EXECUTE FUNCTION public.report_votes_guard_update();

REVOKE UPDATE ON public.report_votes FROM authenticated, anon;
GRANT UPDATE (direction) ON public.report_votes TO authenticated;

DROP POLICY IF EXISTS report_votes_update ON public.report_votes;
CREATE POLICY report_votes_update
  ON public.report_votes
  FOR UPDATE
  TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND direction = ANY (ARRAY['-1'::integer, 1])
    AND EXISTS (
      SELECT 1 FROM public.reports r
      WHERE r.id = report_votes.report_id
        AND r.visibility = 'public'
    )
  );

CREATE OR REPLACE FUNCTION public.reports_guard_author_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'Cannot change report author';
  end if;

  if new.id is distinct from old.id then
    raise exception 'Cannot change report id';
  end if;

  if new.created_at is distinct from old.created_at then
    raise exception 'Cannot change report created_at';
  end if;

  if new.status is distinct from old.status
     and not public.is_reports_owner() then
    raise exception 'Only the reports owner can change status';
  end if;

  if new.visibility not in ('public', 'private') then
    raise exception 'Invalid visibility';
  end if;

  if new.category not in ('bug', 'feature', 'player') then
    raise exception 'Invalid category';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reports_force_created_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  NEW.created_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reports_force_created_at ON public.reports;
CREATE TRIGGER reports_force_created_at
  BEFORE INSERT ON public.reports
  FOR EACH ROW
  EXECUTE FUNCTION public.reports_force_created_at();

REVOKE INSERT (created_at, id), UPDATE (created_at, id) ON public.reports FROM authenticated, anon;

ALTER TABLE public.reports DROP CONSTRAINT IF EXISTS reports_extra_len;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_extra_len
  CHECK (extra IS NULL OR octet_length(extra::text) <= 12000);

DROP POLICY IF EXISTS report_storage_delete ON storage.objects;
CREATE POLICY report_storage_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'report-attachments'
    AND (
      public.is_reports_owner()
      OR owner = (SELECT auth.uid())
      OR owner_id = (SELECT auth.uid())::text
      OR (
        (storage.foldername(name))[2] IS DISTINCT FROM 'comments'
        AND EXISTS (
          SELECT 1 FROM public.reports r
          WHERE (r.id)::text = (storage.foldername(objects.name))[1]
            AND r.user_id = (SELECT auth.uid())
        )
      )
      OR (
        (storage.foldername(name))[2] = 'comments'
        AND EXISTS (
          SELECT 1 FROM public.report_comments c
          WHERE (c.id)::text = (storage.foldername(objects.name))[3]
            AND (c.report_id)::text = (storage.foldername(objects.name))[1]
            AND c.user_id = (SELECT auth.uid())
        )
      )
    )
  );

CREATE OR REPLACE FUNCTION private.normalize_username(p_username text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT lower(
    regexp_replace(
      normalize(COALESCE(private.unicode_trim(p_username), ''), NFKC),
      '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFF8]',
      '',
      'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION private.username_has_hidden_chars(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT COALESCE(p_username, '') ~ (
    '[' ||
    chr(160) || chr(5760) ||
    chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) ||
    chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) ||
    chr(8202) || chr(8203) || chr(8204) || chr(8205) || chr(8206) ||
    chr(8207) || chr(8232) || chr(8233) || chr(8234) || chr(8235) ||
    chr(8236) || chr(8237) || chr(8238) || chr(8239) || chr(8287) ||
    chr(8288) || chr(12288) || chr(65279) ||
    chr(173) || chr(847) || chr(1564) || chr(4447) || chr(4448) ||
    chr(6158) || chr(6159) || chr(6155) || chr(6156) || chr(6157) ||
    chr(8203) || chr(8288) || chr(12644) ||
    ']'
  )
  OR COALESCE(p_username, '') ~ '[\u2060-\u206F\uFE00-\uFE0F]';
$function$;

CREATE OR REPLACE FUNCTION private.username_is_reserved(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT private.normalize_username(p_username) IN (
    'everyone',
    'here',
    '@everyone',
    '@here',
    'red creeper'
  );
$function$;

CREATE OR REPLACE FUNCTION public.enforce_message_poll_shape()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_opts jsonb;
  v_elem jsonb;
  v_len int;
  v_seen text[] := '{}';
  v_key text;
  v_question text;
BEGIN
  IF NEW.message_kind IS DISTINCT FROM 'poll' THEN
    RETURN NEW;
  END IF;

  IF NEW.poll IS NULL OR jsonb_typeof(NEW.poll) <> 'object' THEN
    RAISE EXCEPTION 'Poll payload must be a JSON object';
  END IF;

  IF NEW.poll ? 'closed' THEN
    RAISE EXCEPTION 'Poll closed flag is not allowed';
  END IF;

  FOR v_key IN SELECT jsonb_object_keys(NEW.poll)
  LOOP
    IF v_key NOT IN ('question', 'options', 'allowMultiple', 'allow_multiple') THEN
      RAISE EXCEPTION 'Unknown poll field';
    END IF;
  END LOOP;

  IF jsonb_typeof(NEW.poll -> 'question') <> 'string' THEN
    RAISE EXCEPTION 'Poll question must be a string';
  END IF;

  v_question := btrim(NEW.poll ->> 'question');
  IF v_question IS NULL OR char_length(v_question) < 1 THEN
    RAISE EXCEPTION 'Poll question is required';
  END IF;
  IF char_length(NEW.poll ->> 'question') > 300 THEN
    RAISE EXCEPTION 'Poll question is too long';
  END IF;

  v_opts := NEW.poll -> 'options';
  IF v_opts IS NULL OR jsonb_typeof(v_opts) <> 'array' THEN
    RAISE EXCEPTION 'Poll options must be an array of strings';
  END IF;

  v_len := jsonb_array_length(v_opts);
  IF v_len < 2 OR v_len > 10 THEN
    RAISE EXCEPTION 'Poll must have between 2 and 10 options';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_opts)
  LOOP
    IF jsonb_typeof(v_elem) <> 'string' THEN
      RAISE EXCEPTION 'Each poll option must be a string';
    END IF;
    IF char_length(btrim(v_elem #>> '{}')) < 1 THEN
      RAISE EXCEPTION 'Poll options cannot be empty';
    END IF;
    IF char_length(v_elem #>> '{}') > 100 THEN
      RAISE EXCEPTION 'Poll option is too long';
    END IF;
    IF lower(btrim(v_elem #>> '{}')) = ANY (v_seen) THEN
      RAISE EXCEPTION 'Poll options must be unique';
    END IF;
    v_seen := array_append(v_seen, lower(btrim(v_elem #>> '{}')));
  END LOOP;

  IF (NEW.poll ? 'allowMultiple')
     AND jsonb_typeof(NEW.poll -> 'allowMultiple') <> 'boolean' THEN
    RAISE EXCEPTION 'Poll allowMultiple must be a boolean';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_poll_options_frozen()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.message_kind IS DISTINCT FROM 'poll' THEN
    RETURN NEW;
  END IF;
  IF NEW.poll IS DISTINCT FROM OLD.poll THEN
    RAISE EXCEPTION 'Cannot change a poll after posting';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_forwarded_from()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  src_id uuid;
  src_author uuid;
  src_channel uuid;
  src_convo uuid;
  src_server uuid;
  v_name text;
  v_group boolean;
  v_content text;
  v_attachments jsonb;
  v_attachment_url text;
  v_attachment_type text;
  v_kind text;
  v_poll jsonb;
BEGIN
  IF NEW.forwarded_from IS NULL THEN
    RETURN NEW;
  END IF;
  BEGIN
    src_id := NULLIF(NEW.forwarded_from ->> 'messageId', '')::uuid;
  EXCEPTION WHEN others THEN
    NEW.forwarded_from := NULL;
    RETURN NEW;
  END;
  IF src_id IS NULL THEN
    NEW.forwarded_from := NULL;
    RETURN NEW;
  END IF;

  SELECT m.user_id, m.channel_id, m.content, m.attachments, m.attachment_url, m.attachment_type, m.message_kind, m.poll
    INTO src_author, src_channel, v_content, v_attachments, v_attachment_url, v_attachment_type, v_kind, v_poll
  FROM public.messages m WHERE m.id = src_id;

  IF src_author IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = src_id
        AND private.has_channel_permission_for(NEW.user_id, m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission_for(NEW.user_id, m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= now() - interval '1 minute'
        )
        AND NOT (
          m.user_id IS DISTINCT FROM NEW.user_id
          AND (
            private.users_are_blocked(NEW.user_id, m.user_id)
            OR EXISTS (
              SELECT 1 FROM public.ignored_users iu
              WHERE iu.ignorer_id = NEW.user_id AND iu.ignored_id = m.user_id
            )
          )
        )
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
    SELECT c.server_id INTO src_server
    FROM public.channels c
    WHERE c.id = src_channel;
    IF src_server IS NOT NULL
       AND private.member_is_timed_out(src_server, NEW.user_id) THEN
      RAISE EXCEPTION 'You are timed out in this server';
    END IF;
  ELSE
    SELECT d.user_id, d.conversation_id, d.content, d.attachments, d.attachment_url, d.attachment_type
      INTO src_author, src_convo, v_content, v_attachments, v_attachment_url, v_attachment_type
    FROM public.dm_messages d WHERE d.id = src_id;
    IF src_author IS NULL THEN
      RAISE EXCEPTION 'Forward source not found';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = src_convo AND p.user_id = NEW.user_id
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
    IF src_author IS DISTINCT FROM NEW.user_id AND EXISTS (
      SELECT 1 FROM public.ignored_users iu
      WHERE iu.ignorer_id = NEW.user_id AND iu.ignored_id = src_author
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
    SELECT COALESCE(d.is_group, false) INTO v_group
    FROM public.dm_conversations d
    WHERE d.id = src_convo;
    IF COALESCE(v_group, false) THEN
      IF src_author IS DISTINCT FROM NEW.user_id
         AND private.users_are_blocked(NEW.user_id, src_author) THEN
        RAISE EXCEPTION 'Cannot forward a message you cannot view';
      END IF;
    ELSIF EXISTS (
      SELECT 1
      FROM public.dm_participants other
      WHERE other.conversation_id = src_convo
        AND other.user_id <> NEW.user_id
        AND (
          private.users_are_blocked(NEW.user_id, other.user_id)
          OR private.users_are_ignored(NEW.user_id, other.user_id)
        )
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
  END IF;

  SELECT username INTO v_name FROM public.profiles WHERE id = src_author;
  NEW.forwarded_from := jsonb_build_object(
    'from', COALESCE(v_name, 'unknown'),
    'messageId', src_id,
    'userId', src_author
  );
  NEW.content := COALESCE(v_content, '');
  NEW.attachments := COALESCE(v_attachments, '[]'::jsonb);
  NEW.attachment_url := v_attachment_url;
  NEW.attachment_type := v_attachment_type;
  IF TG_TABLE_NAME = 'messages' AND v_kind = 'poll' THEN
    NEW.message_kind := 'poll';
    NEW.poll := v_poll;
  END IF;
  RETURN NEW;
END;
$function$;

DROP FUNCTION IF EXISTS public.list_forward_channels();
CREATE OR REPLACE FUNCTION public.list_forward_channels(
  p_require_attach boolean DEFAULT false
)
RETURNS TABLE(id uuid, server_id uuid, name text, type text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT c.id, c.server_id, c.name, c.type
  FROM public.channels c
  WHERE auth.uid() IS NOT NULL
    AND c.type = 'text'
    AND private.has_channel_permission_for(auth.uid(), c.id, 'SEND_MESSAGES')
    AND (
      NOT COALESCE(p_require_attach, false)
      OR private.has_channel_permission_for(auth.uid(), c.id, 'ATTACH_FILES')
    )
    AND NOT private.member_is_timed_out(c.server_id, auth.uid())
  ORDER BY c.name;
$function$;

REVOKE ALL ON FUNCTION public.list_forward_channels(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_forward_channels(boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_fully_manageable_category_ids(p_server_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(array_agg(cat.id), '{}'::uuid[])
  FROM public.channel_categories cat
  WHERE cat.server_id = p_server_id
    AND (SELECT auth.uid()) IS NOT NULL
    AND private.is_server_member(p_server_id)
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = p_server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(p_server_id, 'ADMINISTRATOR')
      OR private.has_server_permission(p_server_id, 'MANAGE_CHANNELS')
    )
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = p_server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(p_server_id, 'ADMINISTRATOR')
      OR (
        NOT private.category_has_unviewable_channel(cat.id)
        AND private.view_allowed_from_channel_row(
          p_server_id,
          cat.id,
          true,
          COALESCE(cat.permission_overrides, '{}'::jsonb)
        )
      )
    );
$function$;

CREATE OR REPLACE FUNCTION private.clear_timeout_on_administrator()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.roles r
    WHERE r.id = NEW.role_id
      AND COALESCE((r.permissions->>'ADMINISTRATOR')::boolean, false)
  ) THEN
    UPDATE public.server_members
    SET timed_out_until = NULL
    WHERE server_id = NEW.server_id
      AND user_id = NEW.user_id
      AND timed_out_until IS NOT NULL;

    DELETE FROM private.timeout_carryover
    WHERE server_id = NEW.server_id
      AND user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.clear_timeout_on_role_administrator()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF COALESCE((NEW.permissions->>'ADMINISTRATOR')::boolean, false)
     AND NOT COALESCE((OLD.permissions->>'ADMINISTRATOR')::boolean, false) THEN
    UPDATE public.server_members sm
    SET timed_out_until = NULL
    WHERE sm.server_id = NEW.server_id
      AND sm.timed_out_until IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.member_roles mr
        WHERE mr.server_id = NEW.server_id
          AND mr.role_id = NEW.id
          AND mr.user_id = sm.user_id
      );

    DELETE FROM private.timeout_carryover tc
    WHERE tc.server_id = NEW.server_id
      AND EXISTS (
        SELECT 1 FROM public.member_roles mr
        WHERE mr.server_id = NEW.server_id
          AND mr.role_id = NEW.id
          AND mr.user_id = tc.user_id
      );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clear_timeout_on_role_administrator ON public.roles;
CREATE TRIGGER clear_timeout_on_role_administrator
  AFTER UPDATE OF permissions ON public.roles
  FOR EACH ROW
  EXECUTE FUNCTION private.clear_timeout_on_role_administrator();

CREATE OR REPLACE FUNCTION public.transfer_server_ownership(
  p_server_id uuid,
  p_new_owner_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_new_owner_id IS NULL OR p_new_owner_id = v_uid THEN
    RAISE EXCEPTION 'invalid new owner';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not server owner';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = p_server_id AND sm.user_id = p_new_owner_id
  ) THEN
    RAISE EXCEPTION 'new owner must be a member';
  END IF;

  PERFORM set_config('app.allow_owner_transfer', 'on', true);
  UPDATE public.servers
  SET owner_id = p_new_owner_id
  WHERE id = p_server_id AND owner_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'transfer failed';
  END IF;

  UPDATE public.server_members
  SET timed_out_until = NULL
  WHERE server_id = p_server_id
    AND user_id = p_new_owner_id
    AND timed_out_until IS NOT NULL;

  DELETE FROM private.timeout_carryover
  WHERE server_id = p_server_id
    AND user_id = p_new_owner_id;
END;
$function$;
