-- Allow report authors to edit/delete their own reports.
-- Owner (Red Creeper via is_reports_owner()) can edit/delete any report.
-- Non-owners cannot change status or reassign user_id.

drop policy if exists "reports_update_owner" on public.reports;
drop policy if exists "reports_delete_owner" on public.reports;
drop policy if exists "reports_update_author_or_owner" on public.reports;
drop policy if exists "reports_delete_author_or_owner" on public.reports;

create policy "reports_update_author_or_owner"
  on public.reports for update to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_reports_owner()
  )
  with check (
    user_id = (select auth.uid())
    or public.is_reports_owner()
  );

create policy "reports_delete_author_or_owner"
  on public.reports for delete to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_reports_owner()
  );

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

  return new;
end;
$$;

drop trigger if exists reports_guard_author_update on public.reports;
create trigger reports_guard_author_update
  before update on public.reports
  for each row
  execute function public.reports_guard_author_update();

revoke all on function public.reports_guard_author_update() from public;
