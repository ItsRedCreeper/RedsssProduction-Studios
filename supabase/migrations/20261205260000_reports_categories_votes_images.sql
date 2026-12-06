-- Reports: categories, structured details (extra jsonb), vote direction, image attachments.

-- ── Category ───────────────────────────────────────────────────────────────
alter table public.reports
  add column if not exists category text;

update public.reports
set category = 'feature'
where category is null;

alter table public.reports
  alter column category set default 'feature',
  alter column category set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'reports_category_check'
      and conrelid = 'public.reports'::regclass
  ) then
    alter table public.reports
      add constraint reports_category_check
      check (category in ('bug', 'feature', 'player'));
  end if;
end $$;

create index if not exists reports_category_idx on public.reports (category);

-- Keep extra as structured category details (default {}).
alter table public.reports
  alter column extra set default '{}'::jsonb;

-- Insert must include a valid category.
drop policy if exists "reports_insert_own" on public.reports;
create policy "reports_insert_own"
  on public.reports for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and visibility in ('public', 'private')
    and status = 'open'
    and category in ('bug', 'feature', 'player')
  );

-- Guard: non-owners still cannot change status; category must stay valid.
create or replace function public.reports_guard_author_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'Cannot change report author';
  end if;

  if new.status is distinct from old.status
     and not public.is_reports_owner() then
    raise exception 'Only the reports owner can change status';
  end if;

  if new.visibility not in ('public', 'private') then
    raise exception 'Invalid visibility';
  end if;

  if new.category not in ('bug', 'feature', 'player') then
    raise exception 'Invalid category';
  end if;

  return new;
end;
$$;

-- ── Votes: upvote (+1) / downvote (-1), one row per user ───────────────────
alter table public.report_votes
  add column if not exists direction smallint;

update public.report_votes
set direction = 1
where direction is null;

alter table public.report_votes
  alter column direction set default 1,
  alter column direction set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'report_votes_direction_check'
      and conrelid = 'public.report_votes'::regclass
  ) then
    alter table public.report_votes
      add constraint report_votes_direction_check
      check (direction in (-1, 1));
  end if;
end $$;

drop policy if exists "report_votes_update" on public.report_votes;
create policy "report_votes_update"
  on public.report_votes for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and direction in (-1, 1)
    and exists (
      select 1 from public.reports r
      where r.id = report_id and r.visibility = 'public'
    )
  );

grant update on table public.report_votes to authenticated;

-- ── Attachment metadata ───────────────────────────────────────────────────
create table if not exists public.report_attachments (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null default 'image/jpeg',
  byte_size integer,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists report_attachments_report_id_idx
  on public.report_attachments (report_id, sort_order, created_at);

alter table public.report_attachments enable row level security;

drop policy if exists "report_attachments_select" on public.report_attachments;
drop policy if exists "report_attachments_insert" on public.report_attachments;
drop policy if exists "report_attachments_delete" on public.report_attachments;

create policy "report_attachments_select"
  on public.report_attachments for select to authenticated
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

create policy "report_attachments_insert"
  on public.report_attachments for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.reports r
      where r.id = report_id
        and (
          r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );

create policy "report_attachments_delete"
  on public.report_attachments for delete to authenticated
  using (
    exists (
      select 1 from public.reports r
      where r.id = report_id
        and (
          r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );

grant select, insert, delete on table public.report_attachments to authenticated;
grant select, insert, update, delete on table public.report_attachments to service_role;

-- ── Storage bucket (private; signed URLs in app) ───────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'report-attachments',
  'report-attachments',
  false,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Path layout: {report_id}/{filename}
drop policy if exists "report_storage_select" on storage.objects;
drop policy if exists "report_storage_insert" on storage.objects;
drop policy if exists "report_storage_update" on storage.objects;
drop policy if exists "report_storage_delete" on storage.objects;

create policy "report_storage_select"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'report-attachments'
    and exists (
      select 1 from public.reports r
      where r.id::text = (storage.foldername(name))[1]
        and (
          r.visibility = 'public'
          or r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );

create policy "report_storage_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'report-attachments'
    and exists (
      select 1 from public.reports r
      where r.id::text = (storage.foldername(name))[1]
        and (
          r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );

create policy "report_storage_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'report-attachments'
    and exists (
      select 1 from public.reports r
      where r.id::text = (storage.foldername(name))[1]
        and (
          r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  )
  with check (
    bucket_id = 'report-attachments'
    and exists (
      select 1 from public.reports r
      where r.id::text = (storage.foldername(name))[1]
        and (
          r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );

create policy "report_storage_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'report-attachments'
    and exists (
      select 1 from public.reports r
      where r.id::text = (storage.foldername(name))[1]
        and (
          r.user_id = (select auth.uid())
          or public.is_reports_owner()
        )
    )
  );
