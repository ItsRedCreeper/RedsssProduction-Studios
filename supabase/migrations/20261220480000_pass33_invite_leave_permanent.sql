-- Friend invites sent by a departing member must not stay "Invited".
-- Permanent server invites must survive a non-owner leave/kick/ban.
-- Channel-only Create Invite must not mint the server permanent link.

CREATE OR REPLACE FUNCTION private.clear_friend_invites_on_leave()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  DELETE FROM public.server_friend_invites
  WHERE server_id = OLD.server_id
    AND (invitee_id = OLD.user_id OR inviter_id = OLD.user_id);
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION private.dispose_member_invites(
  p_server_id uuid,
  p_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_owner uuid;
BEGIN
  SELECT s.owner_id INTO v_owner
  FROM public.servers s
  WHERE s.id = p_server_id;

  IF v_owner IS NOT NULL THEN
    UPDATE public.invites
    SET creator_id = v_owner
    WHERE server_id = p_server_id
      AND creator_id = p_user_id
      AND COALESCE(is_permanent, false) = true;
  END IF;

  DELETE FROM public.invites
  WHERE server_id = p_server_id
    AND creator_id = p_user_id
    AND COALESCE(is_permanent, false) = false;
END;
$$;

REVOKE ALL ON FUNCTION private.dispose_member_invites(uuid, uuid) FROM PUBLIC, anon, authenticated;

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
    PERFORM private.dispose_member_invites(OLD.server_id, OLD.user_id);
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
    PERFORM private.dispose_member_invites(OLD.server_id, OLD.user_id);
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

  PERFORM private.dispose_member_invites(OLD.server_id, OLD.user_id);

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
  IF COALESCE(NEW.is_permanent, false) THEN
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
$$;

DROP POLICY IF EXISTS "Members can create invites" ON public.invites;
CREATE POLICY "Members can create invites"
  ON public.invites
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = creator_id
    AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    AND (
      COALESCE(is_permanent, false) = false
      OR (
        channel_id IS NULL
        AND private.has_server_permission(server_id, 'CREATE_INVITES')
      )
    )
    AND (
      private.has_server_permission(server_id, 'CREATE_INVITES')
      OR (
        channel_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.channels c
          WHERE c.id = invites.channel_id
            AND c.server_id = invites.server_id
        )
        AND private.has_channel_permission(channel_id, 'CREATE_INVITES')
      )
    )
  );
