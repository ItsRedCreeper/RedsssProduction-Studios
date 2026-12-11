-- Pass 14: block pairs cannot join the same server voice channel.
-- SELECT already hides blocked seats (Pass 13); write + LiveKit still allowed CONNECT-only.

CREATE OR REPLACE FUNCTION public.voice_channel_blocked_for_me(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL OR p_channel_id IS NULL THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.voice_states vs
    WHERE vs.channel_id = p_channel_id
      AND vs.user_id IS DISTINCT FROM me
      AND private.users_are_blocked(me, vs.user_id)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.voice_channel_blocked_for_me(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.voice_channel_blocked_for_me(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION private.enforce_voice_state_block_occupants()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.voice_states vs
    WHERE vs.channel_id = NEW.channel_id
      AND vs.user_id IS DISTINCT FROM NEW.user_id
      AND private.users_are_blocked(NEW.user_id, vs.user_id)
  ) THEN
    RAISE EXCEPTION 'cannot join voice with a blocked user';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_voice_states_block_occupants ON public.voice_states;
CREATE TRIGGER trg_voice_states_block_occupants
  BEFORE INSERT OR UPDATE OF channel_id, user_id
  ON public.voice_states
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_voice_state_block_occupants();

-- Harden EXECUTE grants: migrations revoked PUBLIC but anon still had EXECUTE live.
REVOKE ALL ON FUNCTION public.list_open_password_reset_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_open_password_reset_requests() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.claim_password_reset_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_password_reset_request(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.finish_password_reset_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_password_reset_request(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.reopen_password_reset_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_password_reset_request(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.transfer_server_ownership(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_server_ownership(uuid, uuid) TO authenticated;
