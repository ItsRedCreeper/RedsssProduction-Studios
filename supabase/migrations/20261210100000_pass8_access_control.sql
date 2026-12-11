-- Pass 8: ban actually removes members, insert-time overwrite checks,
-- hide blocked/ignored channel history, scoped attachment reads,
-- freeze call roster keys, funding privacy, sanitized notifications,
-- block/ignore oracle, invite revoke, poll freeze, forward attribution,
-- sticker delete, friend-invite visibility, invite pause.

-- ---------------------------------------------------------------------------
-- Block/ignore helpers (internal). Public RPCs only answer about the caller.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.users_are_blocked(a uuid, b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.blocked_users bu
    WHERE (bu.blocker_id = a AND bu.blocked_id = b)
       OR (bu.blocker_id = b AND bu.blocked_id = a)
  );
$$;

CREATE OR REPLACE FUNCTION private.users_are_ignored(a uuid, b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.ignored_users iu
    WHERE (iu.ignorer_id = a AND iu.ignored_id = b)
       OR (iu.ignorer_id = b AND iu.ignored_id = a)
  );
$$;

CREATE OR REPLACE FUNCTION private.viewer_hides_author(p_author uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF p_author IS NULL OR uid IS NULL OR p_author = uid THEN
    RETURN false;
  END IF;
  IF private.users_are_blocked(uid, p_author) THEN
    RETURN true;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ignored_users iu
    WHERE iu.ignorer_id = uid AND iu.ignored_id = p_author
  ) THEN
    RETURN true;
  END IF;
  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION private.users_are_blocked(uuid, uuid) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION private.users_are_ignored(uuid, uuid) TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION private.viewer_hides_author(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.are_users_blocked(a uuid, b uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  IF auth.uid() IS DISTINCT FROM a AND auth.uid() IS DISTINCT FROM b THEN
    RETURN false;
  END IF;
  RETURN private.users_are_blocked(a, b);
END;
$$;

CREATE OR REPLACE FUNCTION public.are_users_ignored(a uuid, b uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  IF auth.uid() IS DISTINCT FROM a AND auth.uid() IS DISTINCT FROM b THEN
    RETURN false;
  END IF;
  RETURN private.users_are_ignored(a, b);
END;
$$;

REVOKE ALL ON FUNCTION public.are_users_ignored(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.are_users_ignored(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.are_users_ignored(uuid, uuid) TO authenticated, service_role;

-- Mutual friends checks the other person's blocks; use the internal helper.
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
    AND NOT private.users_are_blocked(auth.uid(), m.friend_id)
    AND NOT private.users_are_blocked(other_user_id, m.friend_id)
  ORDER BY p.username;
$$;

-- Policies keep working after the public oracle lock (caller is always a side).
DROP POLICY IF EXISTS "Users can create friendships" ON public.friends;
CREATE POLICY "Users can create friendships"
ON public.friends
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = user_id
  AND status = 'pending'
  AND NOT private.users_are_blocked(user_id, friend_id)
  AND NOT EXISTS (
    SELECT 1 FROM public.ignored_users i
    WHERE (i.ignorer_id = friends.user_id AND i.ignored_id = friends.friend_id)
       OR (i.ignorer_id = friends.friend_id AND i.ignored_id = friends.user_id)
  )
);

-- ---------------------------------------------------------------------------
-- Ban removes membership, voice, invites, and recent messages
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_kick_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos integer;
  v_target_pos integer;
BEGIN
  IF OLD.user_id = v_uid THEN
    RETURN OLD;
  END IF;

  IF current_setting('app.ban_remove', true) = '1' THEN
    RETURN OLD;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    DELETE FROM public.invites
    WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;
    RETURN OLD;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = OLD.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot kick the server owner';
  END IF;

  IF NOT (
    private.has_server_permission(OLD.server_id, 'KICK_MEMBERS')
    OR private.has_server_permission(OLD.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Kick Members permission';
  END IF;

  v_actor_pos := private.member_top_role_position(OLD.server_id, v_uid);
  v_target_pos := private.member_top_role_position(OLD.server_id, OLD.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot kick a member at or above your highest role';
  END IF;

  DELETE FROM public.invites
  WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;

  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_server_ban_effects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF COALESCE(NEW.delete_message_seconds, 0) > 0 THEN
    DELETE FROM public.messages m
    USING public.channels c
    WHERE m.channel_id = c.id
      AND c.server_id = NEW.server_id
      AND m.user_id = NEW.user_id
      AND m.created_at >= now() - make_interval(secs => NEW.delete_message_seconds);
  END IF;

  DELETE FROM public.voice_states
  WHERE server_id = NEW.server_id AND user_id = NEW.user_id;

  DELETE FROM public.invites
  WHERE server_id = NEW.server_id AND creator_id = NEW.user_id;

  PERFORM set_config('app.ban_remove', '1', true);
  DELETE FROM public.server_members
  WHERE server_id = NEW.server_id AND user_id = NEW.user_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_server_ban_effects ON public.server_bans;
CREATE TRIGGER trg_apply_server_ban_effects
AFTER INSERT ON public.server_bans
FOR EACH ROW
EXECUTE FUNCTION public.apply_server_ban_effects();

-- ---------------------------------------------------------------------------
-- Channel overwrite subset also on INSERT
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_channel_override_subset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_overrides jsonb;
  v_entry text;
  v_perm text;
  v_val text;
BEGIN
  IF v_uid IS NULL THEN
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
      v_val := v_overrides -> v_entry ->> v_perm;
      IF lower(COALESCE(v_val, '')) IN ('true', 'allow', '1') THEN
        IF NOT private.has_server_permission_for(v_server_id, v_uid, v_perm) THEN
          RAISE EXCEPTION 'Cannot grant channel overwrite for %', v_perm;
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_channel_override_subset ON public.channels;
CREATE TRIGGER trg_enforce_channel_override_subset
BEFORE INSERT OR UPDATE OF permission_overrides ON public.channels
FOR EACH ROW
EXECUTE FUNCTION public.enforce_channel_override_subset();

DROP TRIGGER IF EXISTS trg_enforce_category_override_subset ON public.channel_categories;
CREATE TRIGGER trg_enforce_category_override_subset
BEFORE INSERT OR UPDATE OF permission_overrides ON public.channel_categories
FOR EACH ROW
EXECUTE FUNCTION public.enforce_channel_override_subset();

-- ---------------------------------------------------------------------------
-- Hide blocked / ignored authors from channel history
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can view messages" ON public.messages;
CREATE POLICY "Members can view messages"
ON public.messages
FOR SELECT
TO authenticated
USING (
  private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
  AND (
    private.has_channel_permission(channel_id, 'READ_MESSAGE_HISTORY')
    OR created_at >= (now() - interval '60 seconds')
  )
  AND NOT private.viewer_hides_author(user_id)
);

CREATE OR REPLACE FUNCTION public.get_channel_messages(
  p_channel_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamp with time zone DEFAULT NULL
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

  IF NOT private.has_channel_permission_for(v_uid, p_channel_id, 'READ_MESSAGE_HISTORY') THEN
    RETURN jsonb_build_object('messages', '[]'::jsonb, 'reactions', '[]'::jsonb);
  END IF;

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
        AND (p_before IS NULL OR m2.created_at < p_before)
        AND NOT private.viewer_hides_author(m2.user_id)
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
    WHERE rx.message_id = ANY (v_ids);
  END IF;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'reactions', v_reactions
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Attachment reads: history + blocks
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "message_attachments_read_scoped" ON storage.objects;
CREATE POLICY "message_attachments_read_scoped"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      (storage.foldername(name))[1] = 'c'
      AND private.has_channel_permission(
        NULLIF((storage.foldername(name))[2], '')::uuid,
        'VIEW_CHANNEL'
      )
      AND (
        private.has_channel_permission(
          NULLIF((storage.foldername(name))[2], '')::uuid,
          'READ_MESSAGE_HISTORY'
        )
        OR created_at >= (now() - interval '60 seconds')
        OR (storage.foldername(name))[3] = (SELECT auth.uid())::text
      )
      AND NOT private.viewer_hides_author(
        NULLIF((storage.foldername(name))[3], '')::uuid
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND public.is_dm_participant(
        NULLIF((storage.foldername(name))[2], '')::uuid
      )
      AND NOT private.users_are_blocked(
        (SELECT auth.uid()),
        NULLIF((storage.foldername(name))[3], '')::uuid
      )
    )
  )
);

-- ---------------------------------------------------------------------------
-- Freeze call roster conversation keys
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_dm_call_immutable_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id THEN
    RAISE EXCEPTION 'Cannot move a call roster row';
  END IF;
  IF TG_TABLE_NAME = 'dm_call_participants'
     AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Cannot reassign a call participant';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_dm_call_participant_keys ON public.dm_call_participants;
CREATE TRIGGER trg_enforce_dm_call_participant_keys
BEFORE UPDATE ON public.dm_call_participants
FOR EACH ROW
EXECUTE FUNCTION public.enforce_dm_call_immutable_conversation();

DROP TRIGGER IF EXISTS trg_enforce_dm_call_session_keys ON public.dm_call_sessions;
CREATE TRIGGER trg_enforce_dm_call_session_keys
BEFORE UPDATE ON public.dm_call_sessions
FOR EACH ROW
EXECUTE FUNCTION public.enforce_dm_call_immutable_conversation();

-- ---------------------------------------------------------------------------
-- Funding notes / Stripe ids: owner only. Public wall uses the redacted RPC.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "funding_contributions_select_authenticated" ON public.funding_contributions;
CREATE POLICY "funding_contributions_select_owner"
ON public.funding_contributions
FOR SELECT
TO authenticated
USING (public.is_funding_owner());

CREATE OR REPLACE VIEW public.funding_contributions_public
WITH (security_invoker = false)
AS
SELECT id, user_id, amount, method, created_at
FROM public.funding_contributions;

GRANT SELECT ON public.funding_contributions_public TO authenticated, anon;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'funding_contributions_public'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.funding_contributions_public;
  END IF;
EXCEPTION WHEN others THEN
  NULL;
END $$;

-- ---------------------------------------------------------------------------
-- Notifications: server-built titles, no client impersonation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_notification(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_body text DEFAULT NULL,
  p_link text DEFAULT NULL,
  p_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
  v_uid uuid := auth.uid();
  v_type text := COALESCE(p_type, 'generic');
  v_name text;
  v_avatar text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid target';
  END IF;

  IF v_uid IS NOT NULL THEN
    IF p_user_id = v_uid THEN
      RAISE EXCEPTION 'cannot notify self via client';
    END IF;
    IF private.users_are_blocked(v_uid, p_user_id) THEN
      RAISE EXCEPTION 'blocked';
    END IF;

    IF v_type = 'friend_request' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.user_id = v_uid AND f.friend_id = p_user_id AND f.status = 'pending'
      ) THEN
        RAISE EXCEPTION 'notification type not allowed';
      END IF;
    ELSIF v_type = 'friend_accepted' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.status = 'accepted'
          AND (
            (f.user_id = v_uid AND f.friend_id = p_user_id)
            OR (f.user_id = p_user_id AND f.friend_id = v_uid)
          )
      ) THEN
        RAISE EXCEPTION 'notification type not allowed';
      END IF;
    ELSIF v_type NOT IN ('friend_declined', 'friend_removed') THEN
      RAISE EXCEPTION 'notification type not allowed';
    END IF;

    SELECT username, avatar_url INTO v_name, v_avatar
    FROM public.profiles WHERE id = v_uid;

    IF v_type = 'friend_request' THEN
      p_title := COALESCE(v_name, 'Someone') || ' sent you a friend request';
      p_link := '/messenger/channels/@me?friends=pending';
    ELSIF v_type = 'friend_accepted' THEN
      p_title := COALESCE(v_name, 'Someone') || ' accepted your friend request';
      p_link := '/messenger/channels/@me?friends=friends';
    ELSIF v_type = 'friend_declined' THEN
      p_title := COALESCE(v_name, 'Someone') || ' declined your friend request';
      p_link := '/messenger/channels/@me?friends=add';
    ELSE
      p_title := COALESCE(v_name, 'Someone') || ' removed you as a friend';
      p_link := '/messenger/channels/@me?friends=friends';
    END IF;
    p_body := NULL;
    p_meta := jsonb_build_object(
      'actor_id', v_uid,
      'actor_name', COALESCE(v_name, 'Someone'),
      'actor_avatar_url', v_avatar
    );
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, link, meta)
  VALUES (
    p_user_id,
    v_type,
    COALESCE(p_title, ''),
    p_body,
    p_link,
    COALESCE(p_meta, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Invites: managers can revoke; pause is enforced; kicked creators lose invites
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Owners can delete invites" ON public.invites;
CREATE POLICY "Owners can delete invites"
ON public.invites
FOR DELETE
TO authenticated
USING (
  creator_id = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = invites.server_id AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'MANAGE_SERVER')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
);

CREATE OR REPLACE FUNCTION public.enforce_invite_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.uses := 0;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND COALESCE(s.invites_paused, false) = true
  ) AND NOT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = auth.uid()
  ) AND NOT private.has_server_permission(NEW.server_id, 'MANAGE_SERVER') THEN
    RAISE EXCEPTION 'Invites are paused for this server';
  END IF;
  IF NEW.channel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.channels c
    WHERE c.id = NEW.channel_id AND c.server_id = NEW.server_id
  ) THEN
    RAISE EXCEPTION 'Invite channel does not belong to this server';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_invite_insert ON public.invites;
CREATE TRIGGER trg_enforce_invite_insert
BEFORE INSERT ON public.invites
FOR EACH ROW
EXECUTE FUNCTION public.enforce_invite_insert();

-- ---------------------------------------------------------------------------
-- Poll options frozen after insert
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_poll_options_frozen()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF OLD.poll IS NULL OR NEW.poll IS NOT DISTINCT FROM OLD.poll THEN
    RETURN NEW;
  END IF;
  IF COALESCE(NEW.poll -> 'options', 'null'::jsonb)
       IS DISTINCT FROM COALESCE(OLD.poll -> 'options', 'null'::jsonb)
     OR COALESCE(NEW.poll -> 'allowMultiple', NEW.poll -> 'allow_multiple', 'null'::jsonb)
       IS DISTINCT FROM COALESCE(OLD.poll -> 'allowMultiple', OLD.poll -> 'allow_multiple', 'null'::jsonb)
     OR COALESCE(NEW.poll ->> 'question', '')
       IS DISTINCT FROM COALESCE(OLD.poll ->> 'question', '') THEN
    RAISE EXCEPTION 'Cannot change poll options after posting';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_poll_options_frozen ON public.messages;
CREATE TRIGGER trg_enforce_poll_options_frozen
BEFORE UPDATE OF poll ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_poll_options_frozen();

-- ---------------------------------------------------------------------------
-- Forward attribution comes from the source message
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
    IF NOT private.has_channel_permission_for(NEW.user_id, src_channel, 'VIEW_CHANNEL') THEN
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
  END IF;

  SELECT username INTO v_name FROM public.profiles WHERE id = src_author;
  NEW.forwarded_from := jsonb_build_object(
    'from', COALESCE(v_name, 'unknown'),
    'messageId', src_id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_forwarded_from_messages ON public.messages;
CREATE TRIGGER trg_enforce_forwarded_from_messages
BEFORE INSERT OR UPDATE OF forwarded_from ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_forwarded_from();

-- dm_messages has no forwarded_from column; channel forwards are enforced above.

-- ---------------------------------------------------------------------------
-- Stickers: Manage Emojis can delete
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "stickers_delete" ON public.server_stickers;
CREATE POLICY "stickers_delete"
ON public.server_stickers
FOR DELETE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = server_stickers.server_id AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'MANAGE_EMOJIS')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  OR (
    created_by = (SELECT auth.uid())
    AND private.has_server_permission(server_id, 'MANAGE_EMOJIS')
  )
);

-- ---------------------------------------------------------------------------
-- Friend invites visible only to inviter or invitee; must be friends
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Inviters can view own friend invites" ON public.server_friend_invites;
CREATE POLICY "Inviters can view own friend invites"
ON public.server_friend_invites
FOR SELECT
TO authenticated
USING (
  inviter_id = (SELECT auth.uid())
  OR invitee_id = (SELECT auth.uid())
);

DROP POLICY IF EXISTS "Members can create friend invites" ON public.server_friend_invites;
CREATE POLICY "Members can create friend invites"
ON public.server_friend_invites
FOR INSERT
TO authenticated
WITH CHECK (
  inviter_id = (SELECT auth.uid())
  AND private.is_server_member(server_id)
  AND NOT private.users_are_blocked(inviter_id, invitee_id)
  AND EXISTS (
    SELECT 1 FROM public.friends f
    WHERE f.status = 'accepted'
      AND (
        (f.user_id = inviter_id AND f.friend_id = invitee_id)
        OR (f.user_id = invitee_id AND f.friend_id = inviter_id)
      )
  )
);
