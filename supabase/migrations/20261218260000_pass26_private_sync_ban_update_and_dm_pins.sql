-- Pass 26: private channel permissions_synced default & INSERT backstop,
-- ban UPDATE hierarchy bypass fix, DM/channel message pin IS DISTINCT FROM fix,
-- create_server_role JSON/rank/anon hardening, and dm_messages reply_to_id guard.

-- ============================================================================
-- 1. Ensure private channels created inside a category are NOT synced by default
-- ============================================================================
ALTER TABLE public.channels
  ALTER COLUMN permissions_synced SET DEFAULT false;

CREATE OR REPLACE FUNCTION public.enforce_channel_server_and_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cat_overrides jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- If caller supplied explicit overrides that differ from the category's,
    -- never silently sync and ignore those overrides.
    IF COALESCE(NEW.permissions_synced, false)
       AND NEW.category_id IS NOT NULL
       AND NEW.permission_overrides IS NOT NULL
       AND NEW.permission_overrides <> '{}'::jsonb THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id;
      IF NEW.permission_overrides IS DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb) THEN
        NEW.permissions_synced := false;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.server_id IS DISTINCT FROM OLD.server_id THEN
      RAISE EXCEPTION 'Cannot move a channel to another server';
    END IF;

    IF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NOT NULL
       AND (
         NEW.category_id IS DISTINCT FROM OLD.category_id
         OR COALESCE(NEW.permissions_synced, false) IS DISTINCT FROM true
       )
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = OLD.category_id;
      IF v_cat_overrides IS NOT NULL THEN
        NEW.permission_overrides := v_cat_overrides;
        NEW.permissions_synced := false;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_channel_server_and_sync ON public.channels;
CREATE TRIGGER trg_enforce_channel_server_and_sync
  BEFORE INSERT OR UPDATE ON public.channels
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_channel_server_and_sync();

-- ============================================================================
-- 2. Shared ban modification hierarchy guard (blocks UPDATE bypass of unban rank)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.assert_can_modify_ban(
  p_server_id uuid,
  p_banned_by uuid,
  p_action text DEFAULT 'modify'
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_pos integer;
  v_banner_pos integer;
BEGIN
  IF v_uid IS NULL OR p_banned_by IS NULL OR p_banned_by = v_uid THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) THEN
    RETURN;
  END IF;
  IF private.has_server_permission(p_server_id, 'ADMINISTRATOR') THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = p_banned_by
  ) THEN
    RAISE EXCEPTION 'Cannot % a ban placed by the server owner', p_action;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = p_server_id AND sm.user_id = p_banned_by
  ) THEN
    v_actor_pos := private.member_top_role_position(p_server_id, v_uid);
    v_banner_pos := private.member_top_role_position(p_server_id, p_banned_by);
    IF v_actor_pos <= v_banner_pos THEN
      RAISE EXCEPTION 'Cannot % a ban placed by a member at or above your highest role', p_action;
    END IF;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_ban_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos integer;
  v_target_pos integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.banned_by IS NULL
     AND OLD.banned_by IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.banned_by) THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    IF TG_OP = 'UPDATE' AND OLD.banned_by IS NOT NULL THEN
      NEW.banned_by := OLD.banned_by;
    ELSIF NEW.banned_by IS NULL THEN
      NEW.banned_by := v_uid;
    END IF;
    RETURN NEW;
  END IF;

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot ban members';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot ban the server owner';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'BAN_MEMBERS')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Ban Members permission';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    PERFORM private.assert_can_modify_ban(NEW.server_id, OLD.banned_by, 'update');
    -- Preserve original banner so lower mods cannot take ownership of a ban row.
    NEW.banned_by := COALESCE(OLD.banned_by, v_uid);
    RETURN NEW;
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot ban a member at or above your highest role';
  END IF;

  NEW.banned_by := v_uid;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_unban_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = OLD.server_id) THEN
    RETURN OLD;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = v_uid
  ) THEN
    RETURN OLD;
  END IF;
  IF private.member_is_timed_out(OLD.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot unban members';
  END IF;
  IF NOT (
    private.has_server_permission(OLD.server_id, 'BAN_MEMBERS')
    OR private.has_server_permission(OLD.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Ban Members permission';
  END IF;

  PERFORM private.assert_can_modify_ban(OLD.server_id, OLD.banned_by, 'lift');
  RETURN OLD;
END;
$function$;

-- ============================================================================
-- 3. Fix inverted IS NOT DISTINCT FROM on attachment edits (fixes DM pinning)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_dm_message_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot move or backdate a DM message';
  END IF;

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
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     ) THEN
    RAISE EXCEPTION 'System DM messages are immutable';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_dm_participant(NEW.conversation_id) THEN
    RAISE EXCEPTION 'Not a DM participant';
  END IF;
  IF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type THEN
    NEW.edited_at := now();
  ELSE
    NEW.edited_at := OLD.edited_at;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_message_content_author_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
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
     OR NEW.attachments IS DISTINCT FROM OLD.attachments
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type THEN
    NEW.edited_at := now();
  ELSE
    NEW.edited_at := OLD.edited_at;
  END IF;

  RETURN NEW;
END;
$function$;

-- ============================================================================
-- 4. Harden create_server_role (JSON object check, actor rank, revoke anon)
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.roles'::regclass
      AND conname = 'roles_permissions_is_object'
  ) THEN
    ALTER TABLE public.roles
      ADD CONSTRAINT roles_permissions_is_object
      CHECK (jsonb_typeof(permissions) = 'object');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.create_server_role(
  p_server_id uuid,
  p_name text,
  p_color text DEFAULT '#99aab5',
  p_permissions jsonb DEFAULT '{}'::jsonb,
  p_hoist boolean DEFAULT false
)
 RETURNS public.roles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_is_admin boolean;
  v_default_pos int;
  v_new_pos int;
  v_actor_pos int;
  v_key text;
  v_created public.roles;
  v_perms jsonb := COALESCE(p_permissions, '{}'::jsonb);
  v_clean_name text := NULLIF(left(btrim(COALESCE(p_name, '')), 64), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF v_clean_name IS NULL THEN
    RAISE EXCEPTION 'Role name is required';
  END IF;
  IF jsonb_typeof(v_perms) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Role permissions must be a JSON object';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    IF private.member_is_timed_out(p_server_id, v_uid) THEN
      RAISE EXCEPTION 'Timed-out members cannot create roles';
    END IF;
    IF NOT private.has_server_permission_for(p_server_id, v_uid, 'MANAGE_ROLES') THEN
      RAISE EXCEPTION 'Missing Manage Roles permission';
    END IF;
  END IF;

  SELECT COALESCE(MAX(r.position), -1) INTO v_default_pos
  FROM public.roles r
  WHERE r.server_id = p_server_id AND r.is_default;
  v_new_pos := v_default_pos + 1;

  v_is_admin := v_is_owner OR private.has_server_permission_for(p_server_id, v_uid, 'ADMINISTRATOR');
  IF NOT v_is_admin THEN
    v_actor_pos := private.member_top_role_position(p_server_id, v_uid);
    -- Actor's custom role at position >= v_new_pos will be shifted up by 1, so only
    -- block callers who have no role above @everyone (v_actor_pos <= v_default_pos).
    IF v_actor_pos <= v_default_pos THEN
      RAISE EXCEPTION 'Cannot create a role at or above your highest role';
    END IF;
    FOR v_key IN SELECT jsonb_object_keys(v_perms)
    LOOP
      IF private.jsonb_flag(v_perms, v_key)
         AND NOT private.has_server_permission_for(p_server_id, v_uid, v_key) THEN
        RAISE EXCEPTION 'Cannot grant permission you do not have: %', v_key;
      END IF;
    END LOOP;
  END IF;

  PERFORM set_config('app.role_create_bypass', '1', true);
  UPDATE public.roles
  SET position = position + 1
  WHERE server_id = p_server_id AND position >= v_new_pos;

  INSERT INTO public.roles (server_id, name, color, position, hoist, permissions, is_default)
  VALUES (p_server_id, v_clean_name, COALESCE(p_color, '#99aab5'), v_new_pos, COALESCE(p_hoist, false), v_perms, false)
  RETURNING * INTO v_created;

  RETURN v_created;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_server_role(uuid, text, text, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_server_role(uuid, text, text, jsonb, boolean) TO authenticated;

-- ============================================================================
-- 5. Enforce dm_messages.reply_to_id belongs to the same conversation
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_dm_reply_same_conversation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.reply_to_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dm_messages m
    WHERE m.id = NEW.reply_to_id AND m.conversation_id = NEW.conversation_id
  ) THEN
    RAISE EXCEPTION 'Reply target does not belong to this conversation';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_dm_reply_same_conversation ON public.dm_messages;
CREATE TRIGGER trg_enforce_dm_reply_same_conversation
  BEFORE INSERT OR UPDATE OF reply_to_id ON public.dm_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_dm_reply_same_conversation();
