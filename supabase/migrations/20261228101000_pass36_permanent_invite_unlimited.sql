-- Pass 36: permanent invites cannot carry a use cap or expiry.

CREATE OR REPLACE FUNCTION public.enforce_invite_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  tries int := 0;
BEGIN
  NEW.uses := 0;
  LOOP
    NEW.code := private.mint_invite_code();
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.invites i WHERE i.code = NEW.code
    );
    tries := tries + 1;
    IF tries > 8 THEN
      RAISE EXCEPTION 'Could not mint an invite code';
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND COALESCE(s.invites_paused, false) = true
  ) AND NOT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = auth.uid()
  ) AND NOT private.has_server_permission(NEW.server_id, 'MANAGE_SERVER') THEN
    RAISE EXCEPTION 'Invites are paused for this server';
  END IF;
  IF COALESCE(NEW.is_permanent, false) THEN
    NEW.max_uses := NULL;
    NEW.expires_at := NULL;
    IF NEW.channel_id IS NOT NULL THEN
      RAISE EXCEPTION 'Permanent invites cannot be scoped to a channel';
    END IF;
    IF NOT private.has_server_permission(NEW.server_id, 'CREATE_INVITES') THEN
      RAISE EXCEPTION 'Missing Create Invite permission';
    END IF;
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
$function$;

ALTER TABLE public.invites
  DROP CONSTRAINT IF EXISTS invites_permanent_unlimited;
ALTER TABLE public.invites
  ADD CONSTRAINT invites_permanent_unlimited
  CHECK (
    NOT COALESCE(is_permanent, false)
    OR (max_uses IS NULL AND expires_at IS NULL)
  );
