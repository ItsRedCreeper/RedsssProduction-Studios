-- Kick, unban, and role removal are checked in the client. This migration
-- closes the server-side gaps those UI checks cannot cover: a former member
-- could still read and use their invite codes, and re-banning after expiry
-- updated the leftover ban row without purging message history.

DROP POLICY IF EXISTS "Members can view invites" ON public.invites;
CREATE POLICY "Members can view invites"
ON public.invites
FOR SELECT
TO authenticated
USING (
  (
    creator_id = (SELECT auth.uid())
    AND private.has_server_permission(server_id, 'CREATE_INVITES')
  )
  OR EXISTS (
    SELECT 1
    FROM public.servers s
    WHERE s.id = invites.server_id
      AND s.owner_id = (SELECT auth.uid())
  )
  OR private.has_server_permission(server_id, 'MANAGE_SERVER')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
);

CREATE OR REPLACE FUNCTION public.enforce_kick_hierarchy()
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
    RETURN OLD;
  END IF;
  IF OLD.user_id = v_uid THEN
    DELETE FROM public.invites
    WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;
    RETURN OLD;
  END IF;
  IF current_setting('app.ban_remove', true) = '1' THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.servers s WHERE s.id = OLD.server_id) THEN
    RETURN OLD;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;
  IF v_is_owner THEN
    DELETE FROM public.invites
    WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;
    RETURN OLD;
  END IF;

  IF private.member_is_timed_out(OLD.server_id, v_uid) THEN
    RAISE EXCEPTION 'Timed-out members cannot kick members';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = OLD.server_id AND s.owner_id = OLD.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot kick the server owner';
  END IF;

  IF NOT (
    private.has_server_permission(OLD.server_id, 'KICK_MEMBERS')
    OR private.has_server_permission(OLD.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Kick Members permission';
  END IF;

  v_actor_pos := private.member_top_role_position(OLD.server_id, v_uid);
  v_target_pos := private.member_top_role_position(OLD.server_id, OLD.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot kick a member at or above your highest role';
  END IF;

  DELETE FROM public.invites
  WHERE server_id = OLD.server_id AND creator_id = OLD.user_id;

  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_server_ban_effects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(NEW.delete_message_seconds, 0) > 0 THEN
    DELETE FROM public.messages m
    USING public.channels c
    WHERE m.channel_id = c.id
      AND c.server_id = NEW.server_id
      AND m.user_id = NEW.user_id
      AND m.created_at >= now() - make_interval(secs => NEW.delete_message_seconds);
  END IF;

  DELETE FROM public.voice_states
  WHERE server_id = NEW.server_id AND user_id = NEW.user_id;

  DELETE FROM public.invites
  WHERE server_id = NEW.server_id AND creator_id = NEW.user_id;

  PERFORM set_config('app.ban_remove', '1', true);
  DELETE FROM public.server_members
  WHERE server_id = NEW.server_id AND user_id = NEW.user_id;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.join_server_via_invite(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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

  IF v_invite.creator_id IS NULL
     OR (
       v_invite.creator_id <> v_server.owner_id
       AND NOT EXISTS (
         SELECT 1
         FROM public.server_members sm
         WHERE sm.server_id = v_server.id
           AND sm.user_id = v_invite.creator_id
       )
     ) THEN
    RAISE EXCEPTION 'Invite not found';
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
    ON CONFLICT (user_id, channel_id) DO UPDATE
      SET last_read_at = EXCLUDED.last_read_at;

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
$function$;

DELETE FROM public.invites i
WHERE i.creator_id IS NULL
   OR (
     NOT EXISTS (
       SELECT 1
       FROM public.servers s
       WHERE s.id = i.server_id
         AND s.owner_id = i.creator_id
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.server_members sm
       WHERE sm.server_id = i.server_id
         AND sm.user_id = i.creator_id
     )
   );
