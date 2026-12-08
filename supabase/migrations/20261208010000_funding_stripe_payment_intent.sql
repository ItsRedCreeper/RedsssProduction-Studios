-- Idempotent online contributions via PaymentIntent id (embedded Payment Element).

alter table public.funding_contributions
  add column if not exists stripe_payment_intent_id text;

create unique index if not exists funding_contributions_stripe_pi_uidx
  on public.funding_contributions (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

create or replace function public.record_online_funding_contribution(
  p_user_id uuid,
  p_amount numeric,
  p_name text default null,
  p_stripe_checkout_session_id text default null,
  p_stripe_payment_intent_id text default null
)
returns public.funding_contributions
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.funding_contributions;
  inserted public.funding_contributions;
  profile_name text;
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
      coalesce(nullif(btrim(p_name), ''), profile_name),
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
$$;

revoke all on function public.record_online_funding_contribution(uuid, numeric, text, text, text) from public;
grant execute on function public.record_online_funding_contribution(uuid, numeric, text, text, text) to service_role;

drop function if exists public.record_online_funding_contribution(text, uuid, numeric, text);
