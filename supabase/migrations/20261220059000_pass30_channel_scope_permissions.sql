-- Pass 30 follow-up: channel overwrites, invite scope, timeout caps,
-- nickname length, and private-category lockout.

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
  IF NEW.channel_id IS NOT NULL
     AND NOT private.has_channel_permission_for(auth.uid(), NEW.channel_id, 'CREATE_INVITES') THEN
    RAISE EXCEPTION 'Missing Create Invite permission for this channel';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_server_member_timeout_column()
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
  v_target_is_owner boolean;
BEGIN
  IF NEW.timed_out_until IS NOT DISTINCT FROM OLD.timed_out_until THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  IF NEW.timed_out_until IS NOT NULL
     AND NEW.timed_out_until > now() + interval '7 days' THEN
    RAISE EXCEPTION 'Timeout cannot last longer than 1 week';
  END IF;

  IF NEW.user_id = v_uid THEN
    RAISE EXCEPTION 'Cannot modify your own timeout';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    RETURN NEW;
  END IF;

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot timeout other members';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'TIMEOUT_MEMBERS')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Timeout Members permission';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) INTO v_target_is_owner;
  IF v_target_is_owner THEN
    RAISE EXCEPTION 'Cannot timeout the server owner';
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot timeout a member at or above your highest role';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_default jsonb;
BEGIN
  IF NEW.nickname IS NULL OR length(btrim(NEW.nickname)) = 0 THEN
    NEW.nickname := NULL;
    RETURN NEW;
  END IF;
  NEW.nickname := btrim(NEW.nickname);
  IF char_length(NEW.nickname) > 32 THEN
    RAISE EXCEPTION 'Nickname must be 32 characters or fewer';
  END IF;
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) THEN
    RETURN NEW;
  END IF;
  -- Membership does not exist yet during INSERT, so read the default role.
  SELECT r.permissions INTO v_default
  FROM public.roles r
  WHERE r.server_id = NEW.server_id
    AND r.is_default
  LIMIT 1;
  IF NEW.user_id = v_uid AND (
    private.jsonb_flag(v_default, 'CHANGE_NICKNAME')
    OR private.jsonb_flag(v_default, 'MANAGE_NICKNAMES')
    OR private.jsonb_flag(v_default, 'ADMINISTRATOR')
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Missing Change Nickname permission';
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos int;
  v_target_pos int;
BEGIN
  IF NEW.nickname IS NOT DISTINCT FROM OLD.nickname THEN
    RETURN NEW;
  END IF;

  IF NEW.nickname IS NOT NULL THEN
    NEW.nickname := btrim(NEW.nickname);
    IF NEW.nickname = '' THEN
      NEW.nickname := NULL;
    ELSIF char_length(NEW.nickname) > 32 THEN
      RAISE EXCEPTION 'Nickname must be 32 characters or fewer';
    END IF;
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

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Cannot change nickname while timed out';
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
$$;

ALTER TABLE public.server_members
  DROP CONSTRAINT IF EXISTS server_members_nickname_len;
ALTER TABLE public.server_members
  ADD CONSTRAINT server_members_nickname_len
  CHECK (nickname IS NULL OR char_length(nickname) <= 32);

CREATE OR REPLACE FUNCTION private.enforce_channel_manage_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides_changed boolean;
  v_settings_changed boolean;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  v_overrides_changed :=
    NEW.permission_overrides IS DISTINCT FROM OLD.permission_overrides
    OR NEW.permissions_synced IS DISTINCT FROM OLD.permissions_synced;
  v_settings_changed :=
    NEW.name IS DISTINCT FROM OLD.name
    OR NEW.topic IS DISTINCT FROM OLD.topic
    OR NEW.slowmode_seconds IS DISTINCT FROM OLD.slowmode_seconds
    OR NEW.nsfw IS DISTINCT FROM OLD.nsfw
    OR NEW.category_id IS DISTINCT FROM OLD.category_id
    OR NEW.position IS DISTINCT FROM OLD.position
    OR NEW.type IS DISTINCT FROM OLD.type;

  IF v_overrides_changed
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_ROLES') THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
  END IF;
  IF v_settings_changed
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_CHANNELS') THEN
    RAISE EXCEPTION 'Missing Manage Channel permission for this channel';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_channel_manage_scope ON public.channels;
CREATE TRIGGER trg_enforce_channel_manage_scope
  BEFORE UPDATE ON public.channels
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_channel_manage_scope();

CREATE OR REPLACE FUNCTION private.keep_private_category_manager_view()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  v_overrides := COALESCE(NEW.permission_overrides, '{}'::jsonb);
  IF COALESCE(v_overrides -> '@everyone' ->> 'VIEW_CHANNEL', '') IN ('false', 'deny')
     OR (v_overrides -> '@everyone' -> 'VIEW_CHANNEL') = 'false'::jsonb THEN
    v_overrides := jsonb_set(
      v_overrides,
      ARRAY['user:' || v_uid::text, 'VIEW_CHANNEL'],
      'true'::jsonb,
      true
    );
    NEW.permission_overrides := v_overrides;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_keep_private_category_manager_view ON public.channel_categories;
CREATE TRIGGER trg_keep_private_category_manager_view
  BEFORE INSERT OR UPDATE OF permission_overrides ON public.channel_categories
  FOR EACH ROW
  EXECUTE FUNCTION private.keep_private_category_manager_view();

REVOKE ALL ON FUNCTION private.enforce_channel_manage_scope() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.keep_private_category_manager_view() FROM PUBLIC, anon, authenticated;
