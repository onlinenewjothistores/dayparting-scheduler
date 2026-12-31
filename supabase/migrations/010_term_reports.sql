-- Keyword and search term figures for the Campaign analytics page.
-- One new table. No existing table, function or data is changed.
begin;

create table public.term_reports (
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_id text not null,
  kind text not null check (kind in ('keywords', 'searchTerms')),
  report_id text,             -- the report Amazon is still preparing, if any
  requested_at timestamptz,
  synced_at timestamptz,      -- the figures saved are as of this time
  rows jsonb not null default '[]',
  last_error text,
  primary key (user_id, profile_id, kind)
);
alter table public.term_reports enable row level security;
revoke all on public.term_reports from anon, authenticated;
-- The website can only look, and only at the profile in use.
grant select on public.term_reports to authenticated;
grant select, insert, update, delete on public.term_reports to service_role;
create policy own_read on public.term_reports for select to authenticated
  using (user_id = (select auth.uid()) and profile_id = (select public.current_profile()));

commit;
