-- Enable Realtime for reports tables (RLS still filters what each client receives).
-- FULL replica identity so DELETE payloads include row data for RLS checks.

do $$
begin
  begin
    alter publication supabase_realtime add table public.reports;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.report_votes;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.report_comments;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.report_attachments;
  exception when duplicate_object then null;
  end;
end $$;

alter table public.reports replica identity full;
alter table public.report_votes replica identity full;
alter table public.report_comments replica identity full;
alter table public.report_attachments replica identity full;
