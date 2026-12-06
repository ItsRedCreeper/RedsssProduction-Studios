-- Idempotent Stripe online contributions + authenticated reads for realtime.

alter table public.funding_contributions
  add column if not exists stripe_checkout_session_id text;

create unique index if not exists funding_contributions_stripe_session_uidx
  on public.funding_contributions (stripe_checkout_session_id)
  where stripe_checkout_session_id is not null;

drop policy if exists "funding_contributions_select_owner" on public.funding_contributions;
drop policy if exists "funding_contributions_select_authenticated" on public.funding_contributions;

create policy "funding_contributions_select_authenticated"
  on public.funding_contributions for select
  to authenticated
  using (true);

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'funding_contributions'
  ) then
    alter publication supabase_realtime add table public.funding_contributions;
  end if;
end $$;

create or replace function public.record_online_funding_contribution(
  p_stripe_checkout_session_id text,
  p_user_id uuid,
  p_amount numeric,
  p_name text default null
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
begin
  if p_stripe_checkout_session_id is null
     or btrim(p_stripe_checkout_session_id) = '' then
    raise exception 'stripe_checkout_session_id required';
  end if;

  if p_user_id is null then
    raise exception 'user_id required';
  end if;

  if p_amount is null or p_amount < 0.01 or p_amount > 10000 then
    raise exception 'invalid amount';
  end if;

  select * into existing
  from public.funding_contributions
  where stripe_checkout_session_id = p_stripe_checkout_session_id
  limit 1;

  if found then
    return existing;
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
      stripe_checkout_session_id
    )
    values (
      p_user_id,
      coalesce(nullif(btrim(p_name), ''), profile_name),
      round(p_amount::numeric, 2),
      'online',
      null,
      p_user_id,
      p_stripe_checkout_session_id
    )
    returning * into inserted;

    return inserted;
  exception
    when unique_violation then
      select * into existing
      from public.funding_contributions
      where stripe_checkout_session_id = p_stripe_checkout_session_id
      limit 1;
      return existing;
  end;
end;
$$;

revoke all on function public.record_online_funding_contribution(text, uuid, numeric, text) from public;
grant execute on function public.record_online_funding_contribution(text, uuid, numeric, text) to service_role;
