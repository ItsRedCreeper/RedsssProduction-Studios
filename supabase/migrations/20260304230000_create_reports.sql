-- Site reports: bugs, player reports, idea suggestions.
-- Authenticated users can insert their own rows; review via dashboard (service role).

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('bug', 'player', 'idea')),
  title text,
  description text not null,
  extra jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'reviewed', 'closed'))
);

create index if not exists reports_created_at_idx on public.reports (created_at desc);
create index if not exists reports_type_status_idx on public.reports (type, status);
create index if not exists reports_user_id_idx on public.reports (user_id);

alter table public.reports enable row level security;

drop policy if exists "Users can insert their own reports" on public.reports;
create policy "Users can insert their own reports"
  on public.reports
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

-- No SELECT/UPDATE/DELETE for authenticated — owner reviews in the dashboard.

grant insert on table public.reports to authenticated;
grant select, insert, update, delete on table public.reports to service_role;
