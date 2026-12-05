-- Reports redo: visibility (public/private), statuses, votes, comments, owner RLS.
-- Owner = profiles.username exactly 'Red Creeper'.

create or replace function public.is_reports_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.username = 'Red Creeper'
  );
$$;

revoke all on function public.is_reports_owner() from public;
grant execute on function public.is_reports_owner() to authenticated;
grant execute on function public.is_reports_owner() to service_role;

alter table public.reports
  add column if not exists visibility text;

update public.reports
set visibility = 'private'
where visibility is null;

alter table public.reports
  alter column visibility set default 'private',
  alter column visibility set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'reports_visibility_check'
      and conrelid = 'public.reports'::regclass
  ) then
    alter table public.reports
      add constraint reports_visibility_check
      check (visibility in ('public', 'private'));
  end if;
end $$;

alter table public.reports drop constraint if exists reports_type_check;
alter table public.reports alter column type drop not null;

update public.reports set status = 'in_progress' where status = 'reviewed';
update public.reports set status = 'open'
where status not in ('open', 'in_progress', 'done', 'closed', 'wontfix');

alter table public.reports drop constraint if exists reports_status_check;
alter table public.reports
  add constraint reports_status_check
  check (status in ('open', 'in_progress', 'done', 'closed', 'wontfix'));

alter table public.reports alter column status set default 'open';

update public.reports set title = left(description, 80)
where title is null or btrim(title) = '';
alter table public.reports alter column title set not null;

create index if not exists reports_visibility_idx on public.reports (visibility);
create index if not exists reports_status_idx on public.reports (status);

create table if not exists public.report_votes (
  report_id uuid not null references public.reports (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (report_id, user_id)
);

create index if not exists report_votes_user_id_idx on public.report_votes (user_id);

create table if not exists public.report_comments (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) > 0 and char_length(body) <= 4000),
  created_at timestamptz not null default now()
);

create index if not exists report_comments_report_id_created_at_idx
  on public.report_comments (report_id, created_at);

alter table public.reports enable row level security;

drop policy if exists "Users can insert their own reports" on public.reports;
drop policy if exists "reports_select_visible" on public.reports;
drop policy if exists "reports_insert_own" on public.reports;
drop policy if exists "reports_update_owner" on public.reports;
drop policy if exists "reports_delete_owner" on public.reports;

create policy "reports_select_visible"
  on public.reports for select to authenticated
  using (
    visibility = 'public'
    or user_id = (select auth.uid())
    or public.is_reports_owner()
  );

create policy "reports_insert_own"
  on public.reports for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and visibility in ('public', 'private')
    and status = 'open'
  );

create policy "reports_update_owner"
  on public.reports for update to authenticated
  using (public.is_reports_owner())
  with check (public.is_reports_owner());

create policy "reports_delete_owner"
  on public.reports for delete to authenticated
  using (public.is_reports_owner());

grant select, insert, update, delete on table public.reports to authenticated;
grant select, insert, update, delete on table public.reports to service_role;

alter table public.report_votes enable row level security;

drop policy if exists "report_votes_select" on public.report_votes;
drop policy if exists "report_votes_insert" on public.report_votes;
drop policy if exists "report_votes_delete" on public.report_votes;

create policy "report_votes_select"
  on public.report_votes for select to authenticated
  using (
    exists (
      select 1 from public.reports r
      where r.id = report_id
        and (
          r.visibility = 'public'
          or r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );

create policy "report_votes_insert"
  on public.report_votes for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.reports r
      where r.id = report_id and r.visibility = 'public'
    )
  );

create policy "report_votes_delete"
  on public.report_votes for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, delete on table public.report_votes to authenticated;
grant select, insert, update, delete on table public.report_votes to service_role;

alter table public.report_comments enable row level security;

drop policy if exists "report_comments_select" on public.report_comments;
drop policy if exists "report_comments_insert" on public.report_comments;
drop policy if exists "report_comments_delete_own_or_owner" on public.report_comments;

create policy "report_comments_select"
  on public.report_comments for select to authenticated
  using (
    exists (
      select 1 from public.reports r
      where r.id = report_id
        and (
          r.visibility = 'public'
          or r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );

create policy "report_comments_insert"
  on public.report_comments for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.reports r
      where r.id = report_id
        and (
          r.visibility = 'public'
          or r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );

create policy "report_comments_delete_own_or_owner"
  on public.report_comments for delete to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_reports_owner()
  );

grant select, insert, delete on table public.report_comments to authenticated;
grant select, insert, update, delete on table public.report_comments to service_role;
