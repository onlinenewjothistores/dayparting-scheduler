-- Keep saved data of different Amazon profiles apart.
-- Nothing is deleted. Every saved row is marked with a Profile ID, and the website
-- only sees rows of the profile currently in use.

alter table public.campaigns    add column profile_id text;
alter table public.report_rows  add column profile_id text;
alter table public.activity_log add column profile_id text;

-- Existing data belongs to the profile that is in use now.
update public.campaigns c    set profile_id = coalesce((select s.profile_id from public.amazon_settings s where s.user_id = c.user_id), '');
update public.report_rows r  set profile_id = coalesce((select s.profile_id from public.amazon_settings s where s.user_id = r.user_id), '');
update public.activity_log a set profile_id = coalesce((select s.profile_id from public.amazon_settings s where s.user_id = a.user_id), '');

-- New rows are marked automatically: history follows its campaign, others the profile in use.
create function public.fill_profile_id() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.profile_id is null and tg_table_name = 'activity_log' then
    select profile_id into new.profile_id from public.campaigns where id = new.campaign_id;
  end if;
  if new.profile_id is null then
    select profile_id into new.profile_id from public.amazon_settings where user_id = new.user_id;
  end if;
  new.profile_id := coalesce(new.profile_id, '');
  return new;
end $$;
revoke execute on function public.fill_profile_id() from public, anon, authenticated;
create trigger campaigns_profile    before insert on public.campaigns    for each row execute function public.fill_profile_id();
create trigger report_rows_profile  before insert on public.report_rows  for each row execute function public.fill_profile_id();
create trigger activity_log_profile before insert on public.activity_log for each row execute function public.fill_profile_id();

alter table public.campaigns    alter column profile_id set not null;
alter table public.report_rows  alter column profile_id set not null;
alter table public.activity_log alter column profile_id set not null;

-- Two profiles may have campaigns with the same name.
alter table public.campaigns drop constraint campaigns_user_id_name_key;
alter table public.campaigns add unique (user_id, profile_id, name);
alter table public.report_rows drop constraint report_rows_user_id_date_hour_campaign_name_key;
alter table public.report_rows add unique nulls not distinct (user_id, profile_id, date, hour, campaign_name);

-- The website sees only the profile in use. "restrictive" adds to the owner-only rules.
create function public.current_profile() returns text
language sql stable set search_path = '' as $$
  select coalesce((select profile_id from public.amazon_settings where user_id = (select auth.uid())), '')
$$;
revoke execute on function public.current_profile() from public, anon;
grant execute on function public.current_profile() to authenticated, service_role;

create policy current_profile_only on public.campaigns as restrictive for all to authenticated
  using (profile_id = (select public.current_profile())) with check (profile_id = (select public.current_profile()));
create policy current_profile_only on public.report_rows as restrictive for all to authenticated
  using (profile_id = (select public.current_profile())) with check (profile_id = (select public.current_profile()));
create policy current_profile_only on public.activity_log as restrictive for select to authenticated
  using (profile_id = (select public.current_profile()));
create policy current_profile_only on public.schedules as restrictive for all to authenticated
  using (exists (select 1 from public.campaigns c where c.id = campaign_id))
  with check (exists (select 1 from public.campaigns c where c.id = campaign_id));

-- Same report import as before; only the "already exists" rule now includes the profile.
create or replace function public.import_report(p_rows jsonb) returns int
language plpgsql set search_path = '' as $$
declare n int;
begin
  delete from public.report_rows r
  using (select distinct (x->>'date')::date as date, x->>'campaign_name' as campaign_name
         from jsonb_array_elements(p_rows) x) f
  where r.user_id = (select auth.uid()) and r.date = f.date and r.campaign_name = f.campaign_name;

  insert into public.report_rows (date, hour, campaign_name, impressions, clicks, spend, orders, sales)
  select date, hour, campaign_name, impressions, clicks, spend, orders, sales
  from jsonb_to_recordset(p_rows) as x(date date, hour smallint, campaign_name text,
    impressions bigint, clicks bigint, spend numeric, orders bigint, sales numeric);
  get diagnostics n = row_count;

  insert into public.campaigns (name, source)
  select distinct x->>'campaign_name', 'csv' from jsonb_array_elements(p_rows) x
  on conflict (user_id, profile_id, name) do nothing;
  return n;
end $$;
