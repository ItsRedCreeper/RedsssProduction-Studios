-- Voluntary funding contributions (cash recorded by owner; online later via Stripe).

create table if not exists public.funding_contributions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  amount numeric(10, 2) not null check (amount >= 0.01 and amount <= 10000),
  method text not null check (method in ('cash', 'online')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

create index if not exists funding_contributions_created_at_idx
  on public.funding_contributions (created_at desc);

alter table public.funding_contributions enable row level security;

-- Easy-to-change owner id (Red Creeper). Keep in sync with src/lib/funding.ts.
create or replace function public.is_funding_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select auth.uid()) = '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid;
$$;

revoke all on function public.is_funding_owner() from public;
grant execute on function public.is_funding_owner() to anon, authenticated, service_role;

drop policy if exists "funding_contributions_select_public" on public.funding_contributions;
drop policy if exists "funding_contributions_insert_owner" on public.funding_contributions;
drop policy if exists "funding_contributions_delete_owner" on public.funding_contributions;

-- Anyone can read public contribution rows (last funder / recent list).
create policy "funding_contributions_select_public"
  on public.funding_contributions for select
  to anon, authenticated
  using (true);

-- Only the designated owner can insert cash (or other) records.
create policy "funding_contributions_insert_owner"
  on public.funding_contributions for insert
  to authenticated
  with check (
    public.is_funding_owner()
    and created_by = (select auth.uid())
  );

create policy "funding_contributions_delete_owner"
  on public.funding_contributions for delete
  to authenticated
  using (public.is_funding_owner());

grant select on table public.funding_contributions to anon, authenticated;
grant insert, delete on table public.funding_contributions to authenticated;
grant select, insert, update, delete on table public.funding_contributions to service_role;
