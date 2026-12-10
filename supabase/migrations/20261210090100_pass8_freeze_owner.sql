-- Pass 8 follow-up: owner_id may only change via transfer_server_ownership.

CREATE OR REPLACE FUNCTION public.freeze_server_owner_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    IF current_setting('app.allow_owner_transfer', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'Use transfer_server_ownership to change owner';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_freeze_server_owner_id ON public.servers;
CREATE TRIGGER trg_freeze_server_owner_id
BEFORE UPDATE OF owner_id ON public.servers
FOR EACH ROW
EXECUTE FUNCTION public.freeze_server_owner_id();

CREATE OR REPLACE FUNCTION public.transfer_server_ownership(
  p_server_id uuid,
  p_new_owner_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_new_owner_id IS NULL OR p_new_owner_id = v_uid THEN
    RAISE EXCEPTION 'invalid new owner';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not server owner';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = p_server_id AND sm.user_id = p_new_owner_id
  ) THEN
    RAISE EXCEPTION 'new owner must be a member';
  END IF;

  PERFORM set_config('app.allow_owner_transfer', 'on', true);
  UPDATE public.servers
  SET owner_id = p_new_owner_id
  WHERE id = p_server_id AND owner_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'transfer failed';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_server_ownership(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_server_ownership(uuid, uuid) TO authenticated;
