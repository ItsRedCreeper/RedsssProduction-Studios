-- Pass 36: purge banned-user messages only on insert or reactivation.
-- Active ban updates still kick membership, voice, and invites.

CREATE OR REPLACE FUNCTION public.apply_server_ban_effects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_reactivated boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_reactivated :=
      OLD.expires_at IS NOT NULL
      AND OLD.expires_at <= now()
      AND (NEW.expires_at IS NULL OR NEW.expires_at > now());
  END IF;

  IF COALESCE(NEW.delete_message_seconds, 0) > 0
     AND (TG_OP = 'INSERT' OR v_reactivated) THEN
    DELETE FROM public.messages m
    USING public.channels c
    WHERE m.channel_id = c.id
      AND c.server_id = NEW.server_id
      AND m.user_id = NEW.user_id
      AND m.created_at >= now() - make_interval(secs => NEW.delete_message_seconds);
  END IF;

  DELETE FROM public.voice_states
  WHERE server_id = NEW.server_id AND user_id = NEW.user_id;

  PERFORM private.dispose_member_invites(NEW.server_id, NEW.user_id);

  PERFORM set_config('app.ban_remove', '1', true);
  DELETE FROM public.server_members
  WHERE server_id = NEW.server_id
    AND user_id = NEW.user_id
    AND user_id <> (
      SELECT s.owner_id FROM public.servers s WHERE s.id = NEW.server_id
    );

  RETURN NEW;
END;
$function$;
