-- Category overwrite edits were allowed with Manage Channels alone, while
-- channel overwrites already require Manage Permissions. Timeouts of
-- Administrators were stored even though enforcement ignores them, and a
-- 1-week timeout could be rejected when the browser clock ran ahead.

CREATE OR REPLACE FUNCTION private.enforce_category_manage_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT'
     AND COALESCE(NEW.permission_overrides, '{}'::jsonb) = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;
  IF NOT private.has_server_permission(NEW.server_id, 'MANAGE_ROLES') THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this category';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_category_manage_scope() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_category_manage_scope ON public.channel_categories;
CREATE TRIGGER trg_enforce_category_manage_scope
  BEFORE INSERT OR UPDATE OF permission_overrides ON public.channel_categories
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_category_manage_scope();

CREATE OR REPLACE FUNCTION public.enforce_server_member_timeout_column()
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
    NEW.timed_out_until := now() + interval '7 days';
  END IF;

  IF NEW.user_id = v_uid THEN
    RAISE EXCEPTION 'Cannot modify your own timeout';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) INTO v_target_is_owner;
  IF v_target_is_owner THEN
    RAISE EXCEPTION 'Cannot timeout the server owner';
  END IF;

  IF NEW.timed_out_until IS NOT NULL
     AND private.has_server_permission_for(NEW.server_id, NEW.user_id, 'ADMINISTRATOR') THEN
    RAISE EXCEPTION 'Cannot timeout an administrator';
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

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot timeout a member at or above your highest role';
  END IF;

  RETURN NEW;
END;
$function$;
