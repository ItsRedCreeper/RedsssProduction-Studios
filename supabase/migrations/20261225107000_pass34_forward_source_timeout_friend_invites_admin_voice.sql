-- Timed-out members must not forward a source-server message into DMs or
-- another server. Friend-invite updates/deletes honor timeout. Administrators
-- with a leftover timeout can join voice, matching member_is_timed_out.

CREATE OR REPLACE FUNCTION public.enforce_forwarded_from()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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

  SELECT m.user_id, m.channel_id, m.content, m.attachments, m.attachment_url, m.attachment_type
    INTO src_author, src_channel, v_content, v_attachments, v_attachment_url, v_attachment_type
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
  -- Ignore client-supplied body/files — stamp from the verified source.
  NEW.content := COALESCE(v_content, '');
  NEW.attachments := COALESCE(v_attachments, '[]'::jsonb);
  NEW.attachment_url := v_attachment_url;
  NEW.attachment_type := v_attachment_type;
  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "Inviters can delete own friend invites" ON public.server_friend_invites;
CREATE POLICY "Inviters can delete own friend invites"
  ON public.server_friend_invites
  FOR DELETE
  TO authenticated
  USING (
    inviter_id = (SELECT auth.uid())
    AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "Inviters can mark own friend invites delivered" ON public.server_friend_invites;
CREATE POLICY "Inviters can mark own friend invites delivered"
  ON public.server_friend_invites
  FOR UPDATE
  TO authenticated
  USING (
    inviter_id = (SELECT auth.uid())
    AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
  )
  WITH CHECK (
    inviter_id = (SELECT auth.uid())
    AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
  );

CREATE OR REPLACE FUNCTION public.current_user_is_timed_out(p_server_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR p_server_id IS NULL THEN false
    ELSE private.member_is_timed_out(p_server_id, auth.uid())
  END;
$$;

REVOKE ALL ON FUNCTION public.current_user_is_timed_out(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_is_timed_out(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION private.clear_timeout_on_administrator()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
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
$$;

DROP TRIGGER IF EXISTS trg_clear_timeout_on_administrator ON public.member_roles;
CREATE TRIGGER trg_clear_timeout_on_administrator
  AFTER INSERT OR UPDATE OF role_id ON public.member_roles
  FOR EACH ROW
  EXECUTE FUNCTION private.clear_timeout_on_administrator();

UPDATE public.server_members sm
SET timed_out_until = NULL
WHERE sm.timed_out_until IS NOT NULL
  AND private.has_server_permission_for(sm.server_id, sm.user_id, 'ADMINISTRATOR');

DELETE FROM private.timeout_carryover c
WHERE private.has_server_permission_for(c.server_id, c.user_id, 'ADMINISTRATOR');
