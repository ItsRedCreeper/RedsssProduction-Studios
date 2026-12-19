-- Pass 19: 1:1 DM block RLS bypass (hidden co-participant), AutoMod trigger order
-- after forward, storage upload/update/read hardening, poll_votes history gate,
-- server_friend_invites permission/pause/ignore checks, get_user_activities live
-- is_public, get_invite_preview fresh online count, anon RPC revoke.

-- ---------------------------------------------------------------------------
-- 1) 1:1 DM block helper (SECURITY DEFINER — dm_participants RLS hides blocked peers)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.dm_conversation_peer_blocked(
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL OR p_conversation_id IS NULL THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.dm_participants other
    WHERE other.conversation_id = p_conversation_id
      AND other.user_id IS DISTINCT FROM me
      AND private.users_are_blocked(me, other.user_id)
  );
END;
$function$;

DROP POLICY IF EXISTS "Participants can send dm messages" ON public.dm_messages;
CREATE POLICY "Participants can send dm messages"
ON public.dm_messages
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND public.is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT public.dm_conversation_peer_blocked_or_ignored(conversation_id)
  )
);

DROP POLICY IF EXISTS "Participants can view dm messages" ON public.dm_messages;
CREATE POLICY "Participants can view dm messages"
ON public.dm_messages
FOR SELECT
TO authenticated
USING (
  public.is_dm_participant(conversation_id)
  AND (
    user_id = (SELECT auth.uid())
    OR NOT EXISTS (
      SELECT 1 FROM public.ignored_users iu
      WHERE iu.ignorer_id = (SELECT auth.uid())
        AND iu.ignored_id = dm_messages.user_id
    )
  )
  AND CASE
    WHEN EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    ) THEN (
      user_id = (SELECT auth.uid())
      OR NOT private.users_are_blocked((SELECT auth.uid()), user_id)
    )
    ELSE NOT private.dm_conversation_peer_blocked(conversation_id)
  END
);

DROP POLICY IF EXISTS "Authors can update own dm messages" ON public.dm_messages;
CREATE POLICY "Authors can update own dm messages"
ON public.dm_messages
FOR UPDATE
TO authenticated
USING (
  (SELECT auth.uid()) = user_id
  AND public.is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT private.dm_conversation_peer_blocked(conversation_id)
  )
)
WITH CHECK (
  (SELECT auth.uid()) = user_id
  AND public.is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT private.dm_conversation_peer_blocked(conversation_id)
  )
);

DROP POLICY IF EXISTS "Authors can delete own dm messages" ON public.dm_messages;
CREATE POLICY "Authors can delete own dm messages"
ON public.dm_messages
FOR DELETE
TO authenticated
USING (
  (SELECT auth.uid()) = user_id
  AND public.is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT private.dm_conversation_peer_blocked(conversation_id)
  )
);

DROP POLICY IF EXISTS "Participants can pin dm messages" ON public.dm_messages;
CREATE POLICY "Participants can pin dm messages"
ON public.dm_messages
FOR UPDATE
TO authenticated
USING (
  public.is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT private.dm_conversation_peer_blocked(conversation_id)
  )
)
WITH CHECK (
  public.is_dm_participant(conversation_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.dm_conversations d
      WHERE d.id = dm_messages.conversation_id
        AND COALESCE(d.is_group, false) = true
    )
    OR NOT private.dm_conversation_peer_blocked(conversation_id)
  )
);

DROP POLICY IF EXISTS "DM participants can add reactions" ON public.dm_message_reactions;
CREATE POLICY "DM participants can add reactions"
ON public.dm_message_reactions
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.dm_messages m
    JOIN public.dm_participants p ON p.conversation_id = m.conversation_id
    WHERE m.id = dm_message_reactions.message_id
      AND p.user_id = (SELECT auth.uid())
      AND COALESCE(p.hidden, false) = false
      AND NOT private.viewer_hides_author(m.user_id)
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = m.conversation_id
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(m.conversation_id)
      )
  )
);

-- ---------------------------------------------------------------------------
-- 2) AutoMod must run AFTER trg_enforce_forwarded_from_messages (alphabetical).
--    Also freeze forwarded_from on UPDATE.
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_enforce_automod_on_message ON public.messages;
DROP TRIGGER IF EXISTS trg_z_enforce_automod_on_message ON public.messages;
CREATE TRIGGER trg_z_enforce_automod_on_message
BEFORE INSERT OR UPDATE OF content, poll, forwarded_from ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_automod_on_message();

CREATE OR REPLACE FUNCTION public.enforce_message_immutable_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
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
$$;

-- ---------------------------------------------------------------------------
-- 3) Storage: message-attachments upload / update / read hardening.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "message_attachments_upload_scoped" ON storage.objects;
CREATE POLICY "message_attachments_upload_scoped"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'message-attachments'
  AND POSITION('..' IN name) = 0
  AND (
    (
      (storage.foldername(name))[1] = 'c'
      AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'ATTACH_FILES')
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'SEND_MESSAGES')
      AND NOT private.member_is_timed_out(
        (SELECT c.server_id FROM public.channels c WHERE c.id = ((storage.foldername(name))[2])::uuid),
        (SELECT auth.uid())
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND EXISTS (
        SELECT 1 FROM public.dm_participants p
        WHERE p.conversation_id = ((storage.foldername(name))[2])::uuid
          AND p.user_id = (SELECT auth.uid())
          AND COALESCE(p.hidden, false) = false
      )
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = ((storage.foldername(name))[2])::uuid
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(((storage.foldername(name))[2])::uuid)
      )
    )
  )
);

DROP POLICY IF EXISTS "message_attachments_update_own" ON storage.objects;
CREATE POLICY "message_attachments_update_own"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (
      (storage.foldername(name))[1] = 'c'
      AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND public.is_dm_participant(((storage.foldername(name))[2])::uuid)
    )
  )
)
WITH CHECK (
  bucket_id = 'message-attachments'
  AND POSITION('..' IN name) = 0
  AND (
    (
      (storage.foldername(name))[1] = 'c'
      AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'ATTACH_FILES')
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'SEND_MESSAGES')
      AND NOT private.member_is_timed_out(
        (SELECT c.server_id FROM public.channels c WHERE c.id = ((storage.foldername(name))[2])::uuid),
        (SELECT auth.uid())
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND public.is_dm_participant(((storage.foldername(name))[2])::uuid)
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = ((storage.foldername(name))[2])::uuid
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(((storage.foldername(name))[2])::uuid)
      )
    )
  )
);

DROP POLICY IF EXISTS "message_attachments_read_scoped" ON storage.objects;
CREATE POLICY "message_attachments_read_scoped"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND (storage.foldername(name))[3] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND (
    -- Own upload in a channel: allow with history, or 1-minute window (preview before insert).
    (
      (storage.foldername(name))[1] = 'c'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
      AND (
        private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'READ_MESSAGE_HISTORY')
        OR created_at >= (now() - interval '1 minute')
      )
    )
    OR (
      (storage.foldername(name))[1] = 'c'
      AND private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'VIEW_CHANNEL')
      AND (
        private.has_channel_permission(((storage.foldername(name))[2])::uuid, 'READ_MESSAGE_HISTORY')
        OR created_at >= (now() - interval '1 minute')
      )
      AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
      AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.channel_id = ((storage.foldername(objects.name))[2])::uuid
          AND (
            private.attachment_mentions(coalesce(m.attachment_url, ''), objects.name)
            OR private.attachment_mentions(coalesce(m.attachments::text, ''), objects.name)
          )
          AND NOT private.viewer_hides_author(m.user_id)
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND public.is_dm_participant(((storage.foldername(name))[2])::uuid)
      AND NOT private.users_are_blocked((SELECT auth.uid()), ((storage.foldername(name))[3])::uuid)
      AND NOT EXISTS (
        SELECT 1 FROM public.ignored_users iu
        WHERE iu.ignorer_id = (SELECT auth.uid())
          AND iu.ignored_id = ((storage.foldername(objects.name))[3])::uuid
      )
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = ((storage.foldername(objects.name))[2])::uuid
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT private.dm_conversation_peer_blocked(((storage.foldername(objects.name))[2])::uuid)
      )
      AND (
        (storage.foldername(name))[3] = (SELECT auth.uid())::text
        OR EXISTS (
          SELECT 1
          FROM public.dm_messages d
          WHERE d.conversation_id = ((storage.foldername(objects.name))[2])::uuid
            AND (
              private.attachment_mentions(coalesce(d.attachment_url, ''), objects.name)
              OR private.attachment_mentions(coalesce(d.attachments::text, ''), objects.name)
            )
            AND NOT private.viewer_hides_author(d.user_id)
        )
      )
    )
    OR (
      -- Forwarded into a channel (from channel or DM): allow when a visible forward mentions the path.
      (storage.foldername(name))[1] IN ('c', 'd')
      AND EXISTS (
        SELECT 1
        FROM public.messages m
        WHERE m.forwarded_from IS NOT NULL
          AND (
            private.attachment_mentions(coalesce(m.attachment_url, ''), objects.name)
            OR private.attachment_mentions(coalesce(m.attachments::text, ''), objects.name)
          )
          AND private.has_channel_permission_for((SELECT auth.uid()), m.channel_id, 'VIEW_CHANNEL')
          AND (
            private.has_channel_permission_for((SELECT auth.uid()), m.channel_id, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          )
          AND NOT private.viewer_hides_author(m.user_id)
      )
      AND NOT private.viewer_hides_author(((storage.foldername(name))[3])::uuid)
    )
  )
);

-- ---------------------------------------------------------------------------
-- 4) poll_votes: enforce READ_MESSAGE_HISTORY / 1-min window & hidden author.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "poll_votes_select" ON public.poll_votes;
CREATE POLICY "poll_votes_select"
ON public.poll_votes
FOR SELECT
TO authenticated
USING (
  NOT private.viewer_hides_author(user_id)
  AND EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = poll_votes.message_id
      AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
      AND (
        private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
        OR m.created_at >= now() - interval '1 minute'
      )
      AND NOT private.viewer_hides_author(m.user_id)
  )
);

DROP POLICY IF EXISTS "poll_votes_insert" ON public.poll_votes;
CREATE POLICY "poll_votes_insert"
ON public.poll_votes
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = user_id
  AND EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = poll_votes.message_id
      AND m.message_kind = 'poll'
      AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
      AND private.has_channel_permission(m.channel_id, 'SEND_MESSAGES')
      AND (
        private.has_channel_permission(m.channel_id, 'READ_MESSAGE_HISTORY')
        OR m.created_at >= now() - interval '1 minute'
      )
      AND NOT private.viewer_hides_author(m.user_id)
  )
);

-- ---------------------------------------------------------------------------
-- 5) server_friend_invites: require CREATE_INVITES, not paused, not ignored.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members can create friend invites" ON public.server_friend_invites;
CREATE POLICY "Members can create friend invites"
ON public.server_friend_invites
FOR INSERT
TO authenticated
WITH CHECK (
  inviter_id = (SELECT auth.uid())
  AND private.is_server_member(server_id)
  AND (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_friend_invites.server_id
        AND s.owner_id = (SELECT auth.uid())
    )
    OR (
      private.has_server_permission(server_id, 'CREATE_INVITES')
      AND EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = server_friend_invites.server_id
          AND COALESCE(s.invites_paused, false) = false
      )
    )
  )
  AND NOT private.users_are_blocked(inviter_id, invitee_id)
  AND NOT private.users_are_ignored(inviter_id, invitee_id)
  AND NOT private.users_are_ignored(invitee_id, inviter_id)
  AND EXISTS (
    SELECT 1 FROM public.friends f
    WHERE f.status = 'accepted'
      AND (
        (f.user_id = server_friend_invites.inviter_id AND f.friend_id = server_friend_invites.invitee_id)
        OR (f.user_id = server_friend_invites.invitee_id AND f.friend_id = server_friend_invites.inviter_id)
      )
  )
);

-- ---------------------------------------------------------------------------
-- 6) get_invite_preview: count only fresh online members (2-min window).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_invite_preview(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_invite public.invites%ROWTYPE;
  v_server public.servers%ROWTYPE;
  v_member_count int;
  v_online_count int;
  v_joined boolean;
  v_expired boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_invite
  FROM public.invites i
  WHERE i.code = p_code;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = v_invite.server_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_expired :=
    (v_invite.expires_at IS NOT NULL AND v_invite.expires_at < now())
    OR (v_invite.max_uses IS NOT NULL AND v_invite.uses >= v_invite.max_uses);

  SELECT COUNT(*)::int INTO v_member_count
  FROM public.server_members sm
  WHERE sm.server_id = v_server.id;

  SELECT COUNT(*)::int INTO v_online_count
  FROM public.server_members sm
  INNER JOIN public.profiles p ON p.id = sm.user_id
  WHERE sm.server_id = v_server.id
    AND COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
    AND p.last_seen_at IS NOT NULL
    AND p.last_seen_at > now() - interval '2 minutes';

  v_joined := EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = v_server.id AND sm.user_id = auth.uid()
  );

  RETURN jsonb_build_object(
    'invite', jsonb_build_object(
      'id', v_invite.id,
      'code', v_invite.code,
      'server_id', v_invite.server_id,
      'channel_id', v_invite.channel_id,
      'max_uses', v_invite.max_uses,
      'uses', v_invite.uses,
      'expires_at', v_invite.expires_at,
      'is_permanent', v_invite.is_permanent,
      'expired', v_expired
    ),
    'server', jsonb_build_object(
      'id', v_server.id,
      'name', v_server.name,
      'description', v_server.description,
      'icon_url', v_server.icon_url,
      'is_public', v_server.is_public,
      'invites_paused', v_server.invites_paused
    ),
    'member_count', v_member_count,
    'online_count', v_online_count,
    'joined', v_joined
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 7) get_user_activities: check live servers.is_public (not stale is_public_context).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_user_activities(p_user_ids uuid[])
RETURNS TABLE(
  user_id uuid,
  activity_type text,
  context_id text,
  context_name text,
  context_extra text,
  is_public_context boolean,
  updated_at timestamp with time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    a.user_id,
    a.activity_type,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_id
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_id
    END AS context_id,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_name
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_name
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN
          CASE
            WHEN a.context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND NOT private.has_channel_permission_for(
                auth.uid(),
                a.context_extra::uuid,
                'VIEW_CHANNEL'
              )
              AND NOT (
                COALESCE(s.is_public, false)
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.server_members sm
                  WHERE sm.user_id = auth.uid()
                    AND sm.server_id = s.id
                )
                AND NOT private.channel_hidden_from_everyone(a.context_extra::uuid)
              )
            THEN COALESCE(s.name, a.context_name)
            ELSE a.context_name
          END
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_name
    END AS context_name,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_extra
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_extra
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(s.is_public, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id = s.id
          )
        ) THEN
          CASE
            WHEN a.context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND NOT private.has_channel_permission_for(
                auth.uid(),
                a.context_extra::uuid,
                'VIEW_CHANNEL'
              )
              AND NOT (
                COALESCE(s.is_public, false)
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.server_members sm
                  WHERE sm.user_id = auth.uid()
                    AND sm.server_id = s.id
                )
                AND NOT private.channel_hidden_from_everyone(a.context_extra::uuid)
              )
            THEN NULL
            ELSE a.context_extra
          END
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_extra
    END AS context_extra,
    COALESCE(s.is_public, a.is_public_context) AS is_public_context,
    a.updated_at
  FROM public.user_activity a
  LEFT JOIN public.servers s
    ON a.activity_type IN ('server', 'voice')
   AND s.id::text = a.context_id
  WHERE auth.uid() IS NOT NULL
    AND a.user_id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]))
    AND (
      a.user_id = auth.uid()
      OR (
        EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND (
              (f.user_id = auth.uid() AND f.friend_id = a.user_id)
              OR (f.friend_id = auth.uid() AND f.user_id = a.user_id)
            )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.ignored_users iu
          WHERE (iu.ignorer_id = auth.uid() AND iu.ignored_id = a.user_id)
             OR (iu.ignorer_id = a.user_id AND iu.ignored_id = auth.uid())
        )
        AND NOT private.users_are_blocked(auth.uid(), a.user_id)
      )
    );
$function$;

-- ---------------------------------------------------------------------------
-- 8) Revoke anon/PUBLIC EXECUTE on authenticated-only SECURITY DEFINER RPCs
--    (explicitly grant to authenticated so inheriting roles keep access).
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.accept_friend_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_friend_request(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_account_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_account_session(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.current_user_has_password() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_has_password() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.ensure_dm_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_dm_conversation(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_channel_messages(uuid, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_channel_messages(uuid, integer, timestamptz) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_invite_preview(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_invite_preview(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_mutual_friends(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mutual_friends(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_mutual_servers(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mutual_servers(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_public_channel_messages(uuid, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_channel_messages(uuid, integer, timestamptz) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_public_server_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_server_preview(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_unread_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_summary() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.heartbeat_account_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.heartbeat_account_session(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.heartbeat_presence(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.heartbeat_presence(text, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.is_dm_participant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_dm_participant(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.is_funding_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_funding_owner() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.is_reports_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_reports_owner() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.join_server_via_invite(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_server_via_invite(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_message_reply(uuid, uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notify_message_reply(uuid, uuid, uuid, text, uuid, uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.pending_google_email_link() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pending_google_email_link() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.release_account_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_account_session(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.set_friend_nickname(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_friend_nickname(uuid, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.set_manual_status(text, text, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_manual_status(text, text, boolean, integer, integer) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.user_has_channel_permission(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_has_channel_permission(uuid, text) TO authenticated;
