-- Pass 26 (part 2): poll payload validation, invite read seeding, invite privacy,
-- role-delete cascade fix, and unique starter_message_id index on channel_threads.

-- 1. Validate poll JSON shape on INSERT/UPDATE so a malformed poll cannot crash clients.
CREATE OR REPLACE FUNCTION public.enforce_message_poll_shape()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_opts jsonb;
  v_elem jsonb;
  v_len int;
BEGIN
  IF NEW.message_kind IS DISTINCT FROM 'poll' THEN
    RETURN NEW;
  END IF;

  IF NEW.poll IS NULL OR jsonb_typeof(NEW.poll) <> 'object' THEN
    RAISE EXCEPTION 'Poll payload must be a JSON object';
  END IF;

  IF jsonb_typeof(NEW.poll -> 'question') <> 'string' THEN
    RAISE EXCEPTION 'Poll question must be a string';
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
  END LOOP;

  IF (NEW.poll ? 'allowMultiple')
     AND jsonb_typeof(NEW.poll -> 'allowMultiple') <> 'boolean' THEN
    RAISE EXCEPTION 'Poll allowMultiple must be a boolean';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_poll_shape ON public.messages;
CREATE TRIGGER trg_enforce_message_poll_shape
  BEFORE INSERT OR UPDATE OF message_kind, poll ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_message_poll_shape();

-- 2. Seed user_channel_reads when joining a server via invite so existing history isn't unread.
CREATE OR REPLACE FUNCTION public.join_server_via_invite(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  v_invite public.invites%ROWTYPE;
  v_server public.servers%ROWTYPE;
  v_already boolean;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_invite
  FROM public.invites i
  WHERE i.code = p_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invite not found';
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = v_invite.server_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Server not found';
  END IF;

  IF v_server.invites_paused THEN
    RAISE EXCEPTION 'Invites are paused for this server';
  END IF;

  IF v_invite.expires_at IS NOT NULL AND v_invite.expires_at < now() THEN
    RAISE EXCEPTION 'This invite has expired';
  END IF;

  IF v_invite.max_uses IS NOT NULL AND v_invite.uses >= v_invite.max_uses THEN
    RAISE EXCEPTION 'This invite has reached its use limit';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = v_server.id
      AND b.user_id = uid
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RAISE EXCEPTION 'You are banned from this server';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = v_server.id AND sm.user_id = uid
  ) INTO v_already;

  IF NOT v_already THEN
    INSERT INTO public.server_members (server_id, user_id)
    VALUES (v_server.id, uid);

    INSERT INTO public.user_channel_reads (user_id, channel_id, last_read_at)
    SELECT uid, c.id, now()
    FROM public.channels c
    WHERE c.server_id = v_server.id
    ON CONFLICT (user_id, channel_id) DO NOTHING;

    UPDATE public.invites
    SET uses = uses + 1
    WHERE id = v_invite.id
      AND (max_uses IS NULL OR uses < max_uses);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'This invite has reached its use limit';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'server_id', v_server.id,
    'channel_id', v_invite.channel_id,
    'already_member', v_already
  );
END;
$$;

-- 3. Hide private server details on expired/paused invites and hide previews from banned users.
CREATE OR REPLACE FUNCTION public.get_invite_preview(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_invite public.invites%ROWTYPE;
  v_server public.servers%ROWTYPE;
  v_member_count int;
  v_online_count int;
  v_joined boolean;
  v_expired boolean;
  v_banned boolean;
BEGIN
  IF v_uid IS NULL THEN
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

  v_banned := EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = v_server.id
      AND b.user_id = v_uid
      AND (b.expires_at IS NULL OR b.expires_at > now())
  );
  IF v_banned THEN
    RETURN NULL;
  END IF;

  v_joined := EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = v_server.id AND sm.user_id = v_uid
  );

  v_expired :=
    (v_invite.expires_at IS NOT NULL AND v_invite.expires_at < now())
    OR (v_invite.max_uses IS NOT NULL AND v_invite.uses >= v_invite.max_uses);

  IF (v_expired OR v_server.invites_paused)
     AND NOT v_server.is_public
     AND NOT v_joined THEN
    RETURN NULL;
  END IF;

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
$$;

-- 4. Allow cascading member_roles DELETE when the parent role row has already been deleted
--    (the roles BEFORE DELETE trigger already enforced hierarchy for the deleted role).
CREATE OR REPLACE FUNCTION public.enforce_role_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  IF v_uid IS NULL OR current_setting('app.role_create_bypass', true) = '1' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'roles' THEN
    IF TG_OP = 'UPDATE'
       AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.server_id IS DISTINCT FROM OLD.server_id) THEN
      RAISE EXCEPTION 'Cannot move a role';
    END IF;
    v_server_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.server_id ELSE OLD.server_id END;
    IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id) THEN
      RETURN OLD;
    END IF;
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
           AND NOT (TG_OP = 'UPDATE' AND private.jsonb_flag(OLD.permissions, v_key))
           AND NOT private.has_server_permission_for(v_server_id, v_uid, v_key) THEN
          RAISE EXCEPTION 'Cannot grant permission you do not have: %', v_key;
        END IF;
      END LOOP;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'member_roles rows cannot be updated';
  END IF;
  v_server_id := COALESCE(NEW.server_id, OLD.server_id);
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = v_server_id) THEN
    RETURN OLD;
  END IF;
  v_target_user := COALESCE(NEW.user_id, OLD.user_id);
  SELECT r.position, COALESCE(r.is_default, false)
    INTO v_role_pos, v_is_default
  FROM public.roles r
  WHERE r.id = COALESCE(NEW.role_id, OLD.role_id)
    AND r.server_id = v_server_id;

  IF TG_OP = 'DELETE' AND v_role_pos IS NULL THEN
    RETURN OLD;
  END IF;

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

-- 5. Prevent duplicate threads on the same starter message.
CREATE UNIQUE INDEX IF NOT EXISTS channel_threads_starter_message_uidx
  ON public.channel_threads (starter_message_id)
  WHERE starter_message_id IS NOT NULL;
