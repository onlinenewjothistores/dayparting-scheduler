-- Hourly sync of the Amazon performance report by the server.
-- A new table and a new function. No existing table or data is changed.
begin;

create table public.report_sync (
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_id text not null,
  report_id text,             -- the report Amazon is still preparing, if any
  requested_at timestamptz,   -- when the last report was asked for
  synced_at timestamptz,      -- the figures saved are as of this time
  last_error text,
  primary key (user_id, profile_id)
);
alter table public.report_sync enable row level security;
revoke all on public.report_sync from anon, authenticated;
-- The website can only look, and only at the profile in use.
grant select on public.report_sync to authenticated;
grant select, insert, update, delete on public.report_sync to service_role;
create policy own_read on public.report_sync for select to authenticated
  using (user_id = (select auth.uid()) and profile_id = (select public.current_profile()));

-- The same import as public.import_report, for the server, which has no signed-in user.
create function public.import_report_for(p_user_id uuid, p_profile_id text, p_rows jsonb) returns int
language plpgsql set search_path = '' as $$
declare n int;
begin
  delete from public.report_rows r
  using (select distinct (x->>'date')::date as date, x->>'campaign_name' as campaign_name
         from jsonb_array_elements(p_rows) x) f
  where r.user_id = p_user_id and r.profile_id = p_profile_id and r.date = f.date and r.campaign_name = f.campaign_name;

  insert into public.report_rows (user_id, profile_id, date, hour, campaign_name, impressions, clicks, spend, orders, sales)
  select p_user_id, p_profile_id, date, hour, campaign_name, impressions, clicks, spend, orders, sales
  from jsonb_to_recordset(p_rows) as x(date date, hour smallint, campaign_name text,
    impressions bigint, clicks bigint, spend numeric, orders bigint, sales numeric);
  get diagnostics n = row_count;

  insert into public.campaigns (user_id, profile_id, name, source)
  select distinct p_user_id, p_profile_id, x->>'campaign_name', 'csv' from jsonb_array_elements(p_rows) x
  on conflict (user_id, profile_id, name) do nothing;
  return n;
end $$;
revoke execute on function public.import_report_for(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.import_report_for(uuid, text, jsonb) to service_role;

commit;
