-- Pass 10 follow-up: hide thread names copied from messages the viewer
-- cannot read, let invite creators see existing invites, publish permission
-- rows so role changes refresh, and close forward/call ignore gaps.

-- ---------------------------------------------------------------------------
-- 1) Thread names are copied from starter message text. Return them only
--    when the viewer can still read that starter.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_channel_threads(p_server_id uuid)
RETURNS TABLE (
  id uuid,
  channel_id uuid,
  server_id uuid,
  starter_message_id uuid,
  name text,
  creator_id uuid,
  archived boolean,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    t.id,
    t.channel_id,
    t.server_id,
    t.starter_message_id,
    CASE
      WHEN t.starter_message_id IS NULL THEN t.name
      WHEN EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.id = t.starter_message_id
          AND m.channel_id = t.channel_id
          AND private.has_channel_permission_for(auth.uid(), m.channel_id, 'VIEW_CHANNEL')
          AND (
            private.has_channel_permission_for(auth.uid(), m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND NOT private.viewer_hides_author(m.user_id)
      ) THEN t.name
      ELSE 'Thread'
    END AS name,
    t.creator_id,
    t.archived,
    t.created_at
  FROM public.channel_threads t
  WHERE t.server_id = p_server_id
    AND auth.uid() IS NOT NULL
    AND private.is_server_member(t.server_id)
    AND (
      private.has_server_permission(t.server_id, 'ADMINISTRATOR')
      OR private.has_channel_permission(t.channel_id, 'VIEW_CHANNEL')
      OR EXISTS (
        SELECT 1
        FROM public.servers s
        WHERE s.id = t.server_id AND s.owner_id = auth.uid()
      )
    );
$$;

REVOKE ALL ON FUNCTION public.list_channel_threads(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_channel_threads(uuid) TO authenticated;

REVOKE SELECT ON public.channel_threads FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) Members who can create invites must see the existing permanent invite.
--    Otherwise the invite modal tries to insert a second permanent row and fails.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Invite creators can view server invites" ON public.invites;
CREATE POLICY "Invite creators can view server invites"
ON public.invites
FOR SELECT
TO authenticated
USING (private.has_server_permission(server_id, 'CREATE_INVITES'));

-- ---------------------------------------------------------------------------
-- 3) Permission changes must reach clients that already subscribe to these rows.
-- ---------------------------------------------------------------------------
ALTER TABLE public.channels REPLICA IDENTITY FULL;
ALTER TABLE public.channel_categories REPLICA IDENTITY FULL;
ALTER TABLE public.roles REPLICA IDENTITY FULL;
ALTER TABLE public.member_roles REPLICA IDENTITY FULL;
ALTER TABLE public.channel_threads REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'channels'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.channels;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'channel_categories'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.channel_categories;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'roles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.roles;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'member_roles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.member_roles;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'channel_threads'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.channel_threads;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4) Forwards may only cite a source the sender can currently read.
-- ---------------------------------------------------------------------------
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
  v_name text;
  v_group boolean;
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

  SELECT m.user_id, m.channel_id INTO src_author, src_channel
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
  ELSE
    SELECT d.user_id, d.conversation_id INTO src_author, src_convo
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
        AND private.users_are_blocked(NEW.user_id, other.user_id)
    ) THEN
      RAISE EXCEPTION 'Cannot forward a message you cannot view';
    END IF;
  END IF;

  SELECT username INTO v_name FROM public.profiles WHERE id = src_author;
  NEW.forwarded_from := jsonb_build_object(
    'from', COALESCE(v_name, 'unknown'),
    'messageId', src_id
  );
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5) Missed-call notices follow the same 1:1 block and ignore rules as sends.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.insert_missed_call_dm(p_conversation_id uuid, p_content text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_group boolean;
  v_kind text;
  v_duration text;
  v_caller text;
  v_peer text;
  v_peer_id uuid;
  v_content text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_content IS NULL
     OR (
       p_content NOT LIKE '[[missed_call]]|%'
       AND p_content NOT LIKE '__missed_call__|%'
     ) THEN
    RAISE EXCEPTION 'invalid missed call payload';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dm_participants dp
    WHERE dp.conversation_id = p_conversation_id AND dp.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not a participant';
  END IF;

  SELECT COALESCE(d.is_group, false) INTO v_group
  FROM public.dm_conversations d
  WHERE d.id = p_conversation_id;

  IF NOT COALESCE(v_group, false) AND EXISTS (
    SELECT 1
    FROM public.dm_participants other
    WHERE other.conversation_id = p_conversation_id
      AND other.user_id <> v_uid
      AND (
        private.users_are_blocked(v_uid, other.user_id)
        OR private.users_are_ignored(v_uid, other.user_id)
      )
  ) THEN
    RAISE EXCEPTION 'blocked';
  END IF;

  v_kind := split_part(p_content, '|', 2);
  IF v_kind IS DISTINCT FROM 'video' THEN
    v_kind := 'voice';
  END IF;
  v_duration := split_part(p_content, '|', 5);
  IF v_duration !~ '^[0-9]+$' THEN
    v_duration := '30';
  END IF;

  SELECT COALESCE(username, 'Someone') INTO v_caller
  FROM public.profiles WHERE id = v_uid;

  SELECT other.user_id INTO v_peer_id
  FROM public.dm_participants other
  WHERE other.conversation_id = p_conversation_id
    AND other.user_id <> v_uid
  ORDER BY other.user_id
  LIMIT 1;

  SELECT COALESCE(username, 'Someone') INTO v_peer
  FROM public.profiles WHERE id = v_peer_id;

  v_content := '[[missed_call]]|' || v_kind || '|'
    || replace(COALESCE(v_caller, 'Someone'), '|', '') || '|'
    || replace(COALESCE(v_peer, 'Someone'), '|', '') || '|'
    || v_duration;

  PERFORM set_config('app.system_message', '1', true);
  INSERT INTO public.dm_messages (
    conversation_id, user_id, content, is_system, pinned
  ) VALUES (
    p_conversation_id, v_uid, v_content, true, false
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
