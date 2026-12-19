-- Pass 20: Fix Pass 19 storage objects.name regression, role hierarchy bypass,
-- channel override "yes" bypass, force-add server members, immutable forwarded/system
-- messages & system DMs, report storage overwrite, profile presence column grant,
-- nickname hierarchy, realtime topic 1:1 block, friend notification dedupe,
-- ignored_users replica identity, and stale DM call cleanup.

-- ---------------------------------------------------------------------------
-- 1) Pass 19 regression: qualify objects.name inside subqueries on storage.objects
--    (bare `name` shadowed by channels.name / dm_conversations.name).
--    Drop message_attachments_update_own (client uses upsert:false).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "message_attachments_upload_scoped" ON storage.objects;
CREATE POLICY "message_attachments_upload_scoped"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'message-attachments'
  AND POSITION('..' IN objects.name) = 0
  AND (
    (
      (storage.foldername(objects.name))[1] = 'c'
      AND (storage.foldername(objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(objects.name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(((storage.foldername(objects.name))[2])::uuid, 'ATTACH_FILES')
      AND private.has_channel_permission(((storage.foldername(objects.name))[2])::uuid, 'SEND_MESSAGES')
      AND NOT private.member_is_timed_out(
        (SELECT c.server_id FROM public.channels c WHERE c.id = ((storage.foldername(objects.name))[2])::uuid),
        (SELECT auth.uid())
      )
    )
    OR (
      (storage.foldername(objects.name))[1] = 'd'
      AND (storage.foldername(objects.name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND (storage.foldername(objects.name))[3] = (SELECT auth.uid())::text
      AND EXISTS (
        SELECT 1 FROM public.dm_participants p
        WHERE p.conversation_id = ((storage.foldername(objects.name))[2])::uuid
          AND p.user_id = (SELECT auth.uid())
          AND COALESCE(p.hidden, false) = false
      )
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = ((storage.foldername(objects.name))[2])::uuid
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(((storage.foldername(objects.name))[2])::uuid)
      )
    )
  )
);

DROP POLICY IF EXISTS "message_attachments_update_own" ON storage.objects;

-- ---------------------------------------------------------------------------
-- 2) Role hierarchy: check BOTH OLD and NEW on UPDATE; forbid moving roles;
--    forbid UPDATE on member_roles.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_role_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_server_id uuid;
  v_role_pos int;
  v_is_default boolean;
  v_actor_pos int;
  v_target_user uuid;
  v_target_pos int;
  v_key text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'roles' THEN
    IF TG_OP = 'UPDATE'
       AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.server_id IS DISTINCT FROM OLD.server_id) THEN
      RAISE EXCEPTION 'Cannot move a role';
    END IF;
    v_server_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.server_id ELSE OLD.server_id END;
    IF EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_uid) THEN
      RETURN COALESCE(NEW, OLD);
    END IF;
    v_actor_pos := private.member_top_role_position(v_server_id, v_uid);
    IF TG_OP <> 'INSERT' AND (OLD.position IS NULL OR v_actor_pos <= OLD.position) THEN
      RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
    END IF;
    IF TG_OP <> 'DELETE' AND (NEW.position IS NULL OR v_actor_pos <= NEW.position) THEN
      RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
    END IF;
    IF TG_OP <> 'DELETE' AND NEW.permissions IS NOT NULL
       AND NOT private.has_server_permission_for(v_server_id, v_uid, 'ADMINISTRATOR') THEN
      FOR v_key IN SELECT jsonb_object_keys(NEW.permissions)
      LOOP
        IF private.jsonb_flag(NEW.permissions, v_key)
           AND NOT private.has_server_permission_for(v_server_id, v_uid, v_key) THEN
          RAISE EXCEPTION 'Cannot grant permission you do not have: %', v_key;
        END IF;
      END LOOP;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- member_roles
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'member_roles rows cannot be updated';
  END IF;
  v_server_id := COALESCE(NEW.server_id, OLD.server_id);
  v_target_user := COALESCE(NEW.user_id, OLD.user_id);
  SELECT r.position, COALESCE(r.is_default, false)
    INTO v_role_pos, v_is_default
  FROM public.roles r
  WHERE r.id = COALESCE(NEW.role_id, OLD.role_id)
    AND r.server_id = v_server_id;

  IF EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_uid) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF v_target_user = v_uid THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    IF v_is_default THEN
      RETURN NEW;
    END IF;
  END IF;
  v_actor_pos := private.member_top_role_position(v_server_id, v_uid);
  IF v_role_pos IS NULL OR v_actor_pos <= v_role_pos THEN
    RAISE EXCEPTION 'Cannot manage roles at or above your highest role';
  END IF;
  IF v_target_user IS DISTINCT FROM v_uid THEN
    IF EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id AND s.owner_id = v_target_user) THEN
      RAISE EXCEPTION 'Cannot manage the server owner''s roles';
    END IF;
    v_target_pos := private.member_top_role_position(v_server_id, v_target_user);
    IF v_actor_pos <= v_target_pos THEN
      RAISE EXCEPTION 'Cannot manage roles for a member at or above your highest role';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE UPDATE ON public.member_roles FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) Channel override subset: require JSON booleans so "yes" cannot bypass.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.jsonb_flag(perms jsonb, key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT CASE
    WHEN jsonb_typeof(perms -> key) = 'boolean' THEN (perms ->> key)::boolean
    ELSE false
  END;
$$;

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

-- ---------------------------------------------------------------------------
-- 4) Server owners cannot force-add arbitrary users to their server.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Join public or owner add members" ON public.server_members;
CREATE POLICY "Join public server or owner self-join"
ON public.server_members
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = server_members.server_id
      AND (s.is_public OR s.owner_id = (SELECT auth.uid()))
  )
);

-- ---------------------------------------------------------------------------
-- 5) Forwarded and system messages cannot be edited; stamp edited_at server-side;
--    freeze reply_to_id for non-authors.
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
  IF NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.poll IS NOT DISTINCT FROM OLD.poll
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from
     AND NEW.reply_to_id IS NOT DISTINCT FROM OLD.reply_to_id THEN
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
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url THEN
    NEW.edited_at := now();
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6) System DM messages are immutable; stamp edited_at server-side.
-- ---------------------------------------------------------------------------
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
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
       OR NEW.is_system IS DISTINCT FROM OLD.is_system
     ) THEN
    RAISE EXCEPTION 'System DM messages are immutable';
  END IF;
  IF NOT public.is_dm_participant(NEW.conversation_id) THEN
    RAISE EXCEPTION 'Not a DM participant';
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url THEN
    NEW.edited_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 7) Report storage: prevent report authors from planting/overwriting comments.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "report_storage_update" ON storage.objects;
DROP POLICY IF EXISTS "report_storage_insert" ON storage.objects;
CREATE POLICY "report_storage_insert"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'report-attachments'
  AND POSITION('..' IN objects.name) = 0
  AND (
    (
      (storage.foldername(objects.name))[2] IS DISTINCT FROM 'comments'
      AND EXISTS (
        SELECT 1 FROM public.reports r
        WHERE (r.id)::text = (storage.foldername(objects.name))[1]
          AND (r.user_id = (SELECT auth.uid()) OR public.is_reports_owner())
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.report_comments c
      JOIN public.reports r ON r.id = c.report_id
      WHERE (r.id)::text = (storage.foldername(objects.name))[1]
        AND (storage.foldername(objects.name))[2] = 'comments'
        AND (c.id)::text = (storage.foldername(objects.name))[3]
        AND c.user_id = (SELECT auth.uid())
        AND (r.visibility = 'public' OR r.user_id = (SELECT auth.uid()) OR public.is_reports_owner())
    )
  )
);

-- ---------------------------------------------------------------------------
-- 8) Profiles: restrict client UPDATE to editable profile fields only
--    (presence columns updated via SECURITY DEFINER RPCs).
-- ---------------------------------------------------------------------------
REVOKE UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT UPDATE (username, bio, avatar_url, banner_url, banner_color) ON public.profiles TO authenticated;

-- ---------------------------------------------------------------------------
-- 9) Nickname changes respect role hierarchy.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos int;
  v_target_pos int;
BEGIN
  IF NEW.nickname IS NOT DISTINCT FROM OLD.nickname THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id = v_uid THEN
    IF private.has_server_permission(NEW.server_id, 'CHANGE_NICKNAME')
       OR private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
       OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Missing Change Nickname permission';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Manage Nicknames permission';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot change the server owner''s nickname';
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot change nickname of a member at or above your highest role';
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 10) Realtime topic auth: honor 1:1 block/ignore on DM typing & call topics.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_use_realtime_topic(p_topic text, p_write boolean)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_topic text := p_topic;
BEGIN
  IF v_uid IS NULL OR v_topic IS NULL THEN
    RETURN false;
  END IF;
  IF left(v_topic, 9) = 'realtime:' THEN
    v_topic := substr(v_topic, 10);
  END IF;

  IF v_topic LIKE 'call-inbox:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'call-inbox:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    IF NOT COALESCE(p_write, false) THEN
      RETURN v_id = v_uid;
    END IF;
    IF v_id = v_uid THEN
      RETURN true;
    END IF;
    IF private.users_are_blocked(v_uid, v_id)
       OR private.users_are_ignored(v_uid, v_id)
       OR private.users_are_ignored(v_id, v_uid) THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants me
      JOIN public.dm_participants them
        ON them.conversation_id = me.conversation_id
      WHERE me.user_id = v_uid
        AND them.user_id = v_id
        AND COALESCE(me.hidden, false) = false
        AND COALESCE(them.hidden, false) = false
    );
  END IF;

  IF v_topic LIKE 'call-ctrl:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'call-ctrl:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = v_id
        AND p.user_id = v_uid
        AND COALESCE(p.hidden, false) = false
    ) AND (
      EXISTS (SELECT 1 FROM public.dm_conversations d WHERE d.id = v_id AND COALESCE(d.is_group, false))
      OR NOT public.dm_conversation_peer_blocked_or_ignored(v_id)
    );
  END IF;

  IF v_topic LIKE 'typing:dm:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'typing:dm:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = v_id
        AND p.user_id = v_uid
        AND COALESCE(p.hidden, false) = false
    ) AND (
      EXISTS (SELECT 1 FROM public.dm_conversations d WHERE d.id = v_id AND COALESCE(d.is_group, false))
      OR NOT public.dm_conversation_peer_blocked_or_ignored(v_id)
    );
  END IF;

  IF v_topic LIKE 'typing:channel:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'typing:channel:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  IF v_topic LIKE 'voice-speaking:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'voice-speaking:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  IF v_topic LIKE 'voice-roster:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'voice-roster:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.is_server_member_for(v_id, v_uid);
  END IF;

  RETURN false;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 11) Friend notifications: ignore check + 5-minute dedupe window.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_notification(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_body text DEFAULT NULL::text,
  p_link text DEFAULT NULL::text,
  p_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
    IF private.users_are_ignored(v_uid, p_user_id)
       OR private.users_are_ignored(p_user_id, v_uid) THEN
      RETURN NULL;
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
    ELSIF v_type = 'friend_declined' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.friends f
        WHERE f.status = 'pending'
          AND f.user_id = p_user_id
          AND f.friend_id = v_uid
      ) THEN
        RAISE EXCEPTION 'notification type not allowed';
      END IF;
    ELSIF v_type = 'friend_removed' THEN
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
    ELSE
      RAISE EXCEPTION 'notification type not allowed';
    END IF;

    -- Dedupe repeated friend notifications within 5 minutes.
    SELECT n.id INTO v_id
    FROM public.notifications n
    WHERE n.user_id = p_user_id
      AND n.type = v_type
      AND n.meta->>'actor_id' = v_uid::text
      AND n.created_at > now() - interval '5 minutes'
    LIMIT 1;
    IF v_id IS NOT NULL THEN
      RETURN v_id;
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
$function$;

-- ---------------------------------------------------------------------------
-- 12) ignored_users: REPLICA IDENTITY FULL so DELETE filters sync un-ignore.
-- ---------------------------------------------------------------------------
ALTER TABLE public.ignored_users REPLICA IDENTITY FULL;

-- ---------------------------------------------------------------------------
-- 13) Stale DM call seats & orphan sessions cleanup.
-- ---------------------------------------------------------------------------
ALTER TABLE public.dm_call_participants
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT timezone('utc', now());

CREATE OR REPLACE FUNCTION public.cleanup_stale_dm_calls(
  max_age interval DEFAULT interval '90 seconds'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_deleted integer := 0;
  v_safe_age interval := GREATEST(COALESCE(max_age, interval '90 seconds'), interval '30 seconds');
BEGIN
  DELETE FROM public.dm_call_participants
  WHERE COALESCE(updated_at, joined_at) < timezone('utc', now()) - v_safe_age;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  DELETE FROM public.dm_call_sessions s
  WHERE NOT EXISTS (
    SELECT 1 FROM public.dm_call_participants cp
    WHERE cp.conversation_id = s.conversation_id
  )
  AND COALESCE(s.updated_at, s.created_at) < timezone('utc', now()) - interval '35 seconds';

  RETURN v_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION public.cleanup_stale_dm_calls(interval) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cleanup_stale_dm_calls(interval) TO authenticated;

-- Sweep existing abandoned DM call rows (e.g. 8-day-old orphan).
DELETE FROM public.dm_call_participants
WHERE COALESCE(updated_at, joined_at) < timezone('utc', now()) - interval '90 seconds';
DELETE FROM public.dm_call_sessions s
WHERE NOT EXISTS (
  SELECT 1 FROM public.dm_call_participants cp
  WHERE cp.conversation_id = s.conversation_id
)
AND COALESCE(s.updated_at, s.created_at) < timezone('utc', now()) - interval '35 seconds';
