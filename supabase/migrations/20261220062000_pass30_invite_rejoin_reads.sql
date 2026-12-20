-- Pass 30: invite rejoin must move stale read cursors forward so history from
-- the previous membership does not light unread again.

CREATE OR REPLACE FUNCTION public.join_server_via_invite(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.join_server_via_invite(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_server_via_invite(text) TO authenticated;
