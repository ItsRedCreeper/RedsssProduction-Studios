-- Active funding goal (singleton row) + public total raised helper.

create table if not exists public.funding_goals (
  id boolean primary key default true check (id),
  target_amount numeric(10, 2) not null check (target_amount >= 1 and target_amount <= 1000000),
  description text not null check (char_length(btrim(description)) > 0 and char_length(description) <= 280),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

alter table public.funding_goals enable row level security;

drop policy if exists "funding_goals_select_public" on public.funding_goals;
drop policy if exists "funding_goals_upsert_owner" on public.funding_goals;
drop policy if exists "funding_goals_insert_owner" on public.funding_goals;
drop policy if exists "funding_goals_update_owner" on public.funding_goals;
drop policy if exists "funding_goals_delete_owner" on public.funding_goals;

create policy "funding_goals_select_public"
  on public.funding_goals for select
  to anon, authenticated
  using (true);

create policy "funding_goals_insert_owner"
  on public.funding_goals for insert
  to authenticated
  with check (public.is_funding_owner());

create policy "funding_goals_update_owner"
  on public.funding_goals for update
  to authenticated
  using (public.is_funding_owner())
  with check (public.is_funding_owner());

create policy "funding_goals_delete_owner"
  on public.funding_goals for delete
  to authenticated
  using (public.is_funding_owner());

grant select on table public.funding_goals to anon, authenticated;
grant insert, update, delete on table public.funding_goals to authenticated;
grant select, insert, update, delete on table public.funding_goals to service_role;

-- Public total (contributions table is not directly readable by anon).
create or replace function public.get_funding_total_raised()
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(amount), 0)::numeric(12, 2)
  from public.funding_contributions;
$$;

revoke all on function public.get_funding_total_raised() from public;
grant execute on function public.get_funding_total_raised() to anon, authenticated, service_role;
