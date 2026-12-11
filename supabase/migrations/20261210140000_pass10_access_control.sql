-- Pass 10: restore membership joins, close funding view writes, report
-- attachment ownership, message insert forgeries, history-limited channel
-- loads, mutual-friend block leaks, and expired-ban reapplication.

-- ---------------------------------------------------------------------------
-- 1) Default role assignment must be able to fill a null legacy role_id.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_server_member_immutable_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.server_id IS DISTINCT FROM OLD.server_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.joined_at IS DISTINCT FROM OLD.joined_at THEN
    RAISE EXCEPTION 'Cannot move or reassign a membership row';
  END IF;

  -- Display role_id is unused for real perms. Allow the join trigger to fill
  -- it once with this server's default role; reject every other change.
  IF NEW.role_id IS DISTINCT FROM OLD.role_id THEN
    IF OLD.role_id IS NULL
       AND NEW.role_id IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM public.roles r
         WHERE r.id = NEW.role_id
           AND r.server_id = NEW.server_id
           AND COALESCE(r.is_default, false)
       ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot change membership role_id; use member_roles';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2) Public funding view is readable, not writable. It runs as the table
--    owner, so INSERT/UPDATE/DELETE would bypass contribution RLS.
-- ---------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE
  ON public.funding_contributions_public
  FROM anon, authenticated, PUBLIC;

-- ---------------------------------------------------------------------------
-- 3) Report attachments belong to the report author, reports owner, or the
--    author of the comment they are attached to. Paths stay inside that report.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "report_attachments_insert" ON public.report_attachments;
CREATE POLICY "report_attachments_insert"
ON public.report_attachments
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = user_id
  AND position('..' in storage_path) = 0
  AND (
    (
      comment_id IS NULL
      AND storage_path LIKE (report_id::text || '/%')
      AND EXISTS (
        SELECT 1
        FROM public.reports r
        WHERE r.id = report_attachments.report_id
          AND (r.user_id = (SELECT auth.uid()) OR public.is_reports_owner())
      )
    )
    OR (
      comment_id IS NOT NULL
      AND storage_path LIKE (report_id::text || '/comments/' || comment_id::text || '/%')
      AND EXISTS (
        SELECT 1
        FROM public.report_comments c
        JOIN public.reports r ON r.id = c.report_id
        WHERE c.id = report_attachments.comment_id
          AND c.report_id = report_attachments.report_id
          AND c.user_id = (SELECT auth.uid())
          AND (
            r.visibility = 'public'
            OR r.user_id = (SELECT auth.uid())
            OR public.is_reports_owner()
          )
      )
    )
  )
);

DROP POLICY IF EXISTS "report_storage_insert" ON storage.objects;
CREATE POLICY "report_storage_insert"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'report-attachments'
  AND position('..' in name) = 0
  AND (
    EXISTS (
      SELECT 1
      FROM public.reports r
      WHERE r.id::text = (storage.foldername(name))[1]
        AND (r.user_id = (SELECT auth.uid()) OR public.is_reports_owner())
    )
    OR EXISTS (
      SELECT 1
      FROM public.report_comments c
      JOIN public.reports r ON r.id = c.report_id
      WHERE r.id::text = (storage.foldername(name))[1]
        AND (storage.foldername(name))[2] = 'comments'
        AND c.id::text = (storage.foldername(name))[3]
        AND c.user_id = (SELECT auth.uid())
        AND (
          r.visibility = 'public'
          OR r.user_id = (SELECT auth.uid())
          OR public.is_reports_owner()
        )
    )
  )
);

-- ---------------------------------------------------------------------------
-- 4) Clients cannot backdate messages or pin them on insert.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_message_insert_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_owner boolean := false;
BEGIN
  NEW.created_at := now();
  NEW.edited_at := NULL;

  IF COALESCE(NEW.pinned, false) THEN
    IF TG_TABLE_NAME = 'dm_messages' THEN
      -- DM pins are a later participant update, not an insert flag.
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
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_insert_defaults ON public.messages;
CREATE TRIGGER trg_enforce_message_insert_defaults
BEFORE INSERT ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_insert_defaults();

DROP TRIGGER IF EXISTS trg_enforce_dm_message_insert_defaults ON public.dm_messages;
CREATE TRIGGER trg_enforce_dm_message_insert_defaults
BEFORE INSERT ON public.dm_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_message_insert_defaults();

-- ---------------------------------------------------------------------------
-- 5) Without READ_MESSAGE_HISTORY, channel loads still return the last minute.
--    Reply previews must not reveal older parents.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_channel_messages(
  p_channel_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_limit integer;
  v_history boolean;
  v_messages jsonb;
  v_ids uuid[];
  v_reactions jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN jsonb_build_object('messages', '[]'::jsonb, 'reactions', '[]'::jsonb);
  END IF;

  IF NOT private.is_server_member(v_server_id) THEN
    RAISE EXCEPTION 'Not a server member';
  END IF;

  IF NOT private.has_channel_permission_for(v_uid, p_channel_id, 'VIEW_CHANNEL') THEN
    RAISE EXCEPTION 'Missing View Channel permission';
  END IF;

  v_history := private.has_channel_permission_for(
    v_uid,
    p_channel_id,
    'READ_MESSAGE_HISTORY'
  );

  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at ASC), '[]'::jsonb)
  INTO v_messages
  FROM (
    SELECT
      m.id,
      m.channel_id,
      m.user_id,
      m.content,
      m.created_at,
      m.reply_to_id,
      m.pinned,
      m.edited_at,
      m.attachment_url,
      m.attachment_type,
      m.attachments,
      m.is_system,
      m.thread_id,
      m.message_kind,
      m.poll,
      m.forwarded_from,
      jsonb_build_object(
        'username', COALESCE(p.username, 'Unknown'),
        'avatar_url', p.avatar_url
      ) AS profiles,
      CASE
        WHEN parent.id IS NULL OR private.viewer_hides_author(parent.user_id) THEN NULL
        WHEN NOT v_history AND parent.created_at < now() - interval '1 minute' THEN NULL
        ELSE jsonb_build_object(
          'id', parent.id,
          'content', parent.content,
          'user_id', parent.user_id,
          'profiles', jsonb_build_object(
            'username', COALESCE(pp.username, 'Unknown'),
            'avatar_url', pp.avatar_url
          )
        )
      END AS reply_to
    FROM (
      SELECT *
      FROM public.messages m2
      WHERE m2.channel_id = p_channel_id
        AND m2.thread_id IS NULL
        AND (p_before IS NULL OR m2.created_at < p_before)
        AND NOT private.viewer_hides_author(m2.user_id)
        AND (
          v_history
          OR m2.created_at >= now() - interval '1 minute'
        )
      ORDER BY m2.created_at DESC
      LIMIT v_limit
    ) m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    LEFT JOIN public.messages parent
      ON parent.id = m.reply_to_id AND parent.channel_id = m.channel_id
    LEFT JOIN public.profiles pp ON pp.id = parent.user_id
  ) r;

  SELECT COALESCE(array_agg((msg->>'id')::uuid), ARRAY[]::uuid[])
  INTO v_ids
  FROM jsonb_array_elements(v_messages) AS msg;

  IF cardinality(v_ids) = 0 THEN
    v_reactions := '[]'::jsonb;
  ELSE
    SELECT COALESCE(jsonb_agg(to_jsonb(rx)), '[]'::jsonb)
    INTO v_reactions
    FROM public.message_reactions rx
    WHERE rx.message_id = ANY (v_ids)
      AND NOT private.viewer_hides_author(rx.user_id);
  END IF;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'reactions', v_reactions
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6) Mutual friends stay hidden across blocks.
-- ---------------------------------------------------------------------------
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
  SELECT p.id, p.username, p.avatar_url, p.status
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
  ORDER BY p.username;
$$;

-- ---------------------------------------------------------------------------
-- 7) Expired bans can be reapplied. Upsert needs UPDATE, and effects re-run.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "server_bans_update_mods" ON public.server_bans;
CREATE POLICY "server_bans_update_mods"
ON public.server_bans
FOR UPDATE
TO public
USING (
  EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = server_bans.server_id AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'BAN_MEMBERS')
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = server_bans.server_id AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'BAN_MEMBERS')
);

CREATE OR REPLACE FUNCTION public.enforce_ban_update_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.server_id IS DISTINCT FROM OLD.server_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Cannot move a ban row';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_ban_update_keys ON public.server_bans;
CREATE TRIGGER trg_enforce_ban_update_keys
BEFORE UPDATE ON public.server_bans
FOR EACH ROW
EXECUTE FUNCTION public.enforce_ban_update_keys();

DROP TRIGGER IF EXISTS trg_enforce_ban_hierarchy_update ON public.server_bans;
CREATE TRIGGER trg_enforce_ban_hierarchy_update
BEFORE UPDATE ON public.server_bans
FOR EACH ROW
EXECUTE FUNCTION public.enforce_ban_hierarchy();

DROP TRIGGER IF EXISTS trg_apply_server_ban_effects_update ON public.server_bans;
CREATE TRIGGER trg_apply_server_ban_effects_update
AFTER UPDATE ON public.server_bans
FOR EACH ROW
WHEN (NEW.expires_at IS NULL OR NEW.expires_at > now())
EXECUTE FUNCTION public.apply_server_ban_effects();

-- ---------------------------------------------------------------------------
-- 8) Group DM creation cannot assign another owner, and the first seat belongs
--    to that owner.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authenticated can create conversations" ON public.dm_conversations;
CREATE POLICY "Authenticated can create conversations"
ON public.dm_conversations
FOR INSERT
TO authenticated
WITH CHECK (owner_id IS NULL OR owner_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION private.dm_participants_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_group boolean;
  v_owner uuid;
  v_count integer;
BEGIN
  IF current_setting('app.dm_bypass', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT COALESCE(d.is_group, false), d.owner_id
  INTO v_is_group, v_owner
  FROM public.dm_conversations d
  WHERE d.id = NEW.conversation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found';
  END IF;

  SELECT COUNT(*)::int INTO v_count
  FROM public.dm_participants p
  WHERE p.conversation_id = NEW.conversation_id;

  IF NEW.user_id IS DISTINCT FROM v_uid THEN
    IF NOT public.is_dm_participant(NEW.conversation_id) THEN
      RAISE EXCEPTION 'Not a DM participant';
    END IF;
    IF public.are_users_blocked(v_uid, NEW.user_id) THEN
      RAISE EXCEPTION 'Cannot add a blocked user';
    END IF;
    IF private.users_are_ignored(v_uid, NEW.user_id) THEN
      RAISE EXCEPTION 'Cannot add an ignored user';
    END IF;
    IF v_is_group THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.status = 'accepted'
          AND (
            (f.user_id = v_uid AND f.friend_id = NEW.user_id)
            OR (f.user_id = NEW.user_id AND f.friend_id = v_uid)
          )
      ) THEN
        RAISE EXCEPTION 'Group DMs can only include friends';
      END IF;
      RETURN NEW;
    END IF;
    IF v_count = 1 THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot add members to a 1:1 DM';
  END IF;

  IF v_count = 0 THEN
    IF v_owner IS NOT NULL AND v_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Cannot join this DM';
    END IF;
    RETURN NEW;
  END IF;

  IF public.is_dm_participant(NEW.conversation_id) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cannot join this DM';
END;
$$;

DROP POLICY IF EXISTS "Users can join or invite to dm" ON public.dm_participants;
CREATE POLICY "Users can join or invite to dm"
ON public.dm_participants
FOR INSERT
TO public
WITH CHECK (
  (user_id = (SELECT auth.uid()))
  OR (
    is_dm_participant(conversation_id)
    AND (
      EXISTS (
        SELECT 1
        FROM public.dm_conversations d
        WHERE d.id = dm_participants.conversation_id
          AND COALESCE(d.is_group, false) = true
      )
      OR (
        SELECT count(*)
        FROM public.dm_participants p
        WHERE p.conversation_id = dm_participants.conversation_id
      ) = 1
    )
  )
);
