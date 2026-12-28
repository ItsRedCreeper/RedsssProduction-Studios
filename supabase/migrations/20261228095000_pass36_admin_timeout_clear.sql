-- Pass 36: Administrator grants and @everyone Administrator rejoin can clear
-- timeouts without going through Timeout Members or self-timeout checks.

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

  IF current_setting('app.allow_owner_transfer', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF current_setting('app.allow_admin_timeout_clear', true) = 'on'
     AND NEW.timed_out_until IS NULL
     AND (
       private.has_server_permission_for(NEW.server_id, NEW.user_id, 'ADMINISTRATOR')
       OR EXISTS (
         SELECT 1 FROM public.servers s
         WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
       )
     ) THEN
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

CREATE OR REPLACE FUNCTION private.clear_timeout_on_administrator()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.roles r
    WHERE r.id = NEW.role_id
      AND COALESCE((r.permissions->>'ADMINISTRATOR')::boolean, false)
  ) THEN
    PERFORM set_config('app.allow_admin_timeout_clear', 'on', true);
    UPDATE public.server_members
    SET timed_out_until = NULL
    WHERE server_id = NEW.server_id
      AND user_id = NEW.user_id
      AND timed_out_until IS NOT NULL;
    PERFORM set_config('app.allow_admin_timeout_clear', 'off', true);

    DELETE FROM private.timeout_carryover
    WHERE server_id = NEW.server_id
      AND user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.clear_timeout_on_role_administrator()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF COALESCE((NEW.permissions->>'ADMINISTRATOR')::boolean, false)
     AND NOT COALESCE((OLD.permissions->>'ADMINISTRATOR')::boolean, false) THEN
    PERFORM set_config('app.allow_admin_timeout_clear', 'on', true);
    UPDATE public.server_members sm
    SET timed_out_until = NULL
    WHERE sm.server_id = NEW.server_id
      AND sm.timed_out_until IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.member_roles mr
        WHERE mr.server_id = NEW.server_id
          AND mr.role_id = NEW.id
          AND mr.user_id = sm.user_id
      );
    PERFORM set_config('app.allow_admin_timeout_clear', 'off', true);

    DELETE FROM private.timeout_carryover tc
    WHERE tc.server_id = NEW.server_id
      AND (
        COALESCE(NEW.is_default, false)
        OR EXISTS (
          SELECT 1 FROM public.member_roles mr
          WHERE mr.server_id = NEW.server_id
            AND mr.role_id = NEW.id
            AND mr.user_id = tc.user_id
        )
      );
  END IF;
  RETURN NEW;
END;
$function$;
