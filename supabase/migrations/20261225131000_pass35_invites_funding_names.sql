-- Pass 35: leftover client-chosen invite codes still joined private servers,
-- and Stripe donor names longer than 120 could not be recorded after payment.

DELETE FROM public.invites
WHERE code !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$';

CREATE OR REPLACE FUNCTION public.get_invite_preview(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_invite public.invites%ROWTYPE;
  v_server public.servers%ROWTYPE;
  v_member_count int;
  v_online_count int;
  v_joined boolean;
  v_expired boolean;
  v_banned boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_code IS NULL OR p_code !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_invite
  FROM public.invites i
  WHERE i.code = p_code;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = v_invite.server_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_banned := EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = v_server.id
      AND b.user_id = v_uid
      AND (b.expires_at IS NULL OR b.expires_at > now())
  );
  IF v_banned THEN
    RETURN NULL;
  END IF;

  v_joined := EXISTS (
    SELECT 1 FROM public.server_members sm
    WHERE sm.server_id = v_server.id AND sm.user_id = v_uid
  );

  v_expired :=
    (v_invite.expires_at IS NOT NULL AND v_invite.expires_at < now())
    OR (v_invite.max_uses IS NOT NULL AND v_invite.uses >= v_invite.max_uses);

  IF (v_expired OR v_server.invites_paused)
     AND NOT v_server.is_public
     AND NOT v_joined THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*)::int INTO v_member_count
  FROM public.server_members sm
  WHERE sm.server_id = v_server.id;

  SELECT COUNT(*)::int INTO v_online_count
  FROM public.server_members sm
  INNER JOIN public.profiles p ON p.id = sm.user_id
  WHERE sm.server_id = v_server.id
    AND COALESCE(p.manual_status, '') <> 'offline'
    AND COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
    AND p.last_seen_at IS NOT NULL
    AND p.last_seen_at > now() - interval '2 minutes';

  RETURN jsonb_build_object(
    'invite', jsonb_build_object(
      'id', v_invite.id,
      'code', v_invite.code,
      'server_id', v_invite.server_id,
      'channel_id', v_invite.channel_id,
      'max_uses', v_invite.max_uses,
      'uses', v_invite.uses,
      'expires_at', v_invite.expires_at,
      'is_permanent', v_invite.is_permanent,
      'expired', v_expired
    ),
    'server', jsonb_build_object(
      'id', v_server.id,
      'name', v_server.name,
      'description', v_server.description,
      'icon_url', v_server.icon_url,
      'is_public', v_server.is_public,
      'invites_paused', v_server.invites_paused
    ),
    'member_count', v_member_count,
    'online_count', v_online_count,
    'joined', v_joined
  );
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

  IF p_code IS NULL OR p_code !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$' THEN
    RAISE EXCEPTION 'Invite not found';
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

    DELETE FROM public.notifications n
    WHERE n.user_id = uid
      AND n.type IN ('mention', 'reply')
      AND (
        n.meta->>'server_id' = v_server.id::text
        OR EXISTS (
          SELECT 1
          FROM public.channels c
          WHERE c.server_id = v_server.id
            AND c.id::text = n.meta->>'channel_id'
        )
      );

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

ALTER TABLE public.funding_contributions
  DROP CONSTRAINT IF EXISTS funding_contributions_name_check;

ALTER TABLE public.funding_contributions
  ADD CONSTRAINT funding_contributions_name_check
  CHECK (char_length(btrim(name)) > 0 AND char_length(name) <= 150);

CREATE OR REPLACE FUNCTION public.record_online_funding_contribution(
  p_user_id uuid,
  p_amount numeric,
  p_name text DEFAULT NULL::text,
  p_stripe_checkout_session_id text DEFAULT NULL::text,
  p_stripe_payment_intent_id text DEFAULT NULL::text
)
 RETURNS funding_contributions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  existing public.funding_contributions;
  inserted public.funding_contributions;
  profile_name text;
  donor_name text;
  session_id text := nullif(btrim(coalesce(p_stripe_checkout_session_id, '')), '');
  intent_id text := nullif(btrim(coalesce(p_stripe_payment_intent_id, '')), '');
begin
  if p_user_id is null then
    raise exception 'user_id required';
  end if;

  if p_amount is null or p_amount < 0.01 or p_amount > 10000 then
    raise exception 'invalid amount';
  end if;

  if session_id is null and intent_id is null then
    raise exception 'stripe id required';
  end if;

  if intent_id is not null then
    select * into existing
    from public.funding_contributions
    where stripe_payment_intent_id = intent_id
    limit 1;
    if found then
      return existing;
    end if;
  end if;

  if session_id is not null then
    select * into existing
    from public.funding_contributions
    where stripe_checkout_session_id = session_id
    limit 1;
    if found then
      return existing;
    end if;
  end if;

  select username into profile_name
  from public.profiles
  where id = p_user_id;

  if profile_name is null then
    raise exception 'profile not found';
  end if;

  donor_name := left(coalesce(nullif(btrim(p_name), ''), profile_name), 150);

  begin
    insert into public.funding_contributions (
      user_id,
      name,
      amount,
      method,
      note,
      created_by,
      stripe_checkout_session_id,
      stripe_payment_intent_id
    )
    values (
      p_user_id,
      donor_name,
      round(p_amount::numeric, 2),
      'online',
      null,
      p_user_id,
      session_id,
      intent_id
    )
    returning * into inserted;

    return inserted;
  exception
    when unique_violation then
      if intent_id is not null then
        select * into existing
        from public.funding_contributions
        where stripe_payment_intent_id = intent_id
        limit 1;
        if found then return existing; end if;
      end if;
      if session_id is not null then
        select * into existing
        from public.funding_contributions
        where stripe_checkout_session_id = session_id
        limit 1;
        if found then return existing; end if;
      end if;
      raise;
  end;
end;
$function$;

REVOKE ALL ON FUNCTION public.record_online_funding_contribution(uuid, numeric, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_online_funding_contribution(uuid, numeric, text, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_online_funding_contribution(uuid, numeric, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
