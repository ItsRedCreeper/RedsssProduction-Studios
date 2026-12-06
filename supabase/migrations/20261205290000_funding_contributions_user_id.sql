-- Store contributor as user_id; public list joins profiles via RPC.

alter table public.funding_contributions
  add column if not exists user_id uuid references auth.users (id) on delete cascade;

-- Backfill from free-text name → profiles.username when possible.
update public.funding_contributions c
set user_id = p.id
from public.profiles p
where c.user_id is null
  and c.name is not null
  and lower(btrim(c.name)) = lower(btrim(p.username));

-- Drop rows that cannot be linked (should be none / rare).
delete from public.funding_contributions where user_id is null;

alter table public.funding_contributions
  alter column user_id set not null;

create index if not exists funding_contributions_user_id_idx
  on public.funding_contributions (user_id);

-- Free-text name is no longer required.
alter table public.funding_contributions
  alter column name drop not null;

-- Tighten direct table reads: owner only (public uses list RPC).
drop policy if exists "funding_contributions_select_public" on public.funding_contributions;
drop policy if exists "funding_contributions_select_owner" on public.funding_contributions;

create policy "funding_contributions_select_owner"
  on public.funding_contributions for select
  to authenticated
  using (public.is_funding_owner());

drop policy if exists "funding_contributions_insert_owner" on public.funding_contributions;
create policy "funding_contributions_insert_owner"
  on public.funding_contributions for insert
  to authenticated
  with check (
    public.is_funding_owner()
    and created_by = (select auth.uid())
    and user_id is not null
    and method in ('cash', 'online')
  );

revoke select on table public.funding_contributions from anon;
grant select on table public.funding_contributions to authenticated;

-- Public-safe funder list (avatar + username + amount). No notes.
create or replace function public.list_recent_funding_contributions(lim integer default 8)
returns table (
  id uuid,
  user_id uuid,
  amount numeric,
  method text,
  created_at timestamptz,
  username text,
  avatar_url text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id,
    c.user_id,
    c.amount,
    c.method,
    c.created_at,
    p.username,
    p.avatar_url
  from public.funding_contributions c
  join public.profiles p on p.id = c.user_id
  order by c.created_at desc
  limit greatest(1, least(coalesce(lim, 8), 50));
$$;

revoke all on function public.list_recent_funding_contributions(integer) from public;
grant execute on function public.list_recent_funding_contributions(integer) to anon, authenticated, service_role;
