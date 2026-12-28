-- Dayparting Scheduler: stage 1 schema.
-- Run once in Supabase Dashboard > SQL Editor. Safe to read before running:
-- it only creates new objects (plus the vault extension); it drops nothing.

create extension if not exists supabase_vault with schema vault;

-- ---------------------------------------------------------------- tables

-- Non-secret Amazon settings. Secrets live in Vault only.
create table public.amazon_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  client_id text not null default '',
  region text not null default 'EU' check (region in ('NA','EU','FE')),
  profile_id text not null default '',
  has_client_secret boolean not null default false,
  has_refresh_token boolean not null default false,
  simulation_mode boolean not null default true check (simulation_mode), -- stage 1: locked on
  updated_at timestamptz not null default now()
);

-- In stage 1 status/bid/daily_budget are the SIMULATED Amazon values.
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  source text not null default 'manual' check (source in ('manual','sample','csv')),
  status text not null default 'enabled' check (status in ('enabled','paused')),
  bid numeric(10,2) not null default 10 check (bid > 0),
  daily_budget numeric(12,2) not null default 500 check (daily_budget > 0),
  created_at timestamptz not null default now(),
  unique (user_id, name),
  unique (id, user_id)
);

create table public.schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  campaign_id uuid not null unique,
  start_date date not null,
  end_date date not null,
  days smallint[] not null default '{0,1,2,3,4,5,6}'
    check (cardinality(days) > 0 and days <@ '{0,1,2,3,4,5,6}'::smallint[]),
  base_bid numeric(10,2) not null default 10 check (base_bid > 0),
  max_bid numeric(10,2) not null default 15,
  daily_budget numeric(12,2) not null default 500 check (daily_budget > 0),
  auto_off boolean not null default true,
  off_time text not null default '00:00' check (off_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  on_time text not null default '03:00' check (on_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  slots jsonb not null default '[]' check (jsonb_typeof(slots) = 'array'),
  state text not null default 'active' check (state in ('active','stopping','stopped','ended')),
  updated_at timestamptz not null default clock_timestamp(),
  check (end_date >= start_date),
  check (max_bid >= base_bid),
  foreign key (campaign_id, user_id) references public.campaigns(id, user_id) on delete cascade
);

-- Original values, captured before the first change, used to restore.
create table public.campaign_state (
  campaign_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  original_bid numeric(10,2) not null,
  original_status text not null check (original_status in ('enabled','paused')),
  original_budget numeric(12,2) not null,
  paused_by_app boolean not null default false,
  updated_at timestamptz not null default now(),
  foreign key (campaign_id, user_id) references public.campaigns(id, user_id) on delete cascade
);

create table public.activity_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete set null,
  campaign_name text not null,
  created_at timestamptz not null default now(),
  old_bid numeric(10,2),
  new_bid numeric(10,2),
  note text not null default '',
  status text not null check (status in ('simulated','success','failed')),
  error text,
  attempts smallint not null default 1
);
create index activity_log_user_time on public.activity_log (user_id, created_at desc);

create table public.report_rows (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null,
  hour smallint check (hour between 0 and 23), -- null = daily row
  campaign_name text not null,
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  spend numeric(14,2) not null default 0,
  orders bigint not null default 0,
  sales numeric(14,2) not null default 0,
  is_sample boolean not null default false,
  unique nulls not distinct (user_id, date, hour, campaign_name)
);

-- One row per 5-minute cron bucket: the primary key blocks duplicate runs.
create table public.scheduler_runs (
  bucket timestamptz primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  checked int, changes int, failures int,
  error text
);

-- ---------------------------------------------------- row level security

alter table public.amazon_settings enable row level security;
alter table public.campaigns       enable row level security;
alter table public.schedules       enable row level security;
alter table public.campaign_state  enable row level security;
alter table public.activity_log    enable row level security;
alter table public.report_rows     enable row level security;
alter table public.scheduler_runs  enable row level security;

create policy own_read on public.amazon_settings for select to authenticated using (user_id = (select auth.uid()));

create policy own_read   on public.campaigns for select to authenticated using (user_id = (select auth.uid()));
create policy own_insert on public.campaigns for insert to authenticated with check (user_id = (select auth.uid()));
create policy own_delete_sample on public.campaigns for delete to authenticated using (user_id = (select auth.uid()) and source = 'sample');

create policy own_read   on public.schedules for select to authenticated using (user_id = (select auth.uid()));
create policy own_insert on public.schedules for insert to authenticated with check (user_id = (select auth.uid()));
create policy own_update on public.schedules for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy own_read on public.campaign_state for select to authenticated using (user_id = (select auth.uid()));
create policy own_read on public.activity_log   for select to authenticated using (user_id = (select auth.uid()));

create policy own_all on public.report_rows for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy signed_in_read on public.scheduler_runs for select to authenticated using (true);

-- --------------------------------------------------------------- grants
-- Start from nothing, then grant exactly what each role needs.

revoke all on public.amazon_settings, public.campaigns, public.schedules, public.campaign_state,
  public.activity_log, public.report_rows, public.scheduler_runs from anon, authenticated;

grant select on public.amazon_settings, public.campaign_state, public.activity_log to authenticated;
grant select, insert, delete on public.campaigns to authenticated;
grant select, insert, update on public.schedules to authenticated;
grant select, insert, update, delete on public.report_rows to authenticated;
grant select (bucket, finished_at) on public.scheduler_runs to authenticated;

grant select, insert, update, delete on public.amazon_settings, public.campaigns, public.schedules,
  public.campaign_state, public.activity_log, public.report_rows, public.scheduler_runs to service_role;

-- ------------------------------------------------------------ functions

-- Every edit of a schedule gets a new updated_at, so a run holding old values is rejected.
create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
create trigger schedules_touch before update on public.schedules
  for each row execute function public.touch_updated_at();

-- Apply one change atomically: lock, check nothing moved, update, log.
create function public.apply_campaign_change(
  p_schedule_id uuid, p_schedule_updated_at timestamptz,
  p_expected_bid numeric, p_expected_status text,
  p_bid numeric, p_status text, p_budget numeric,
  p_snapshot jsonb, p_final_state text, p_attempts int
) returns boolean language plpgsql set search_path = '' as $$
declare
  s public.schedules;
  c public.campaigns;
  notes text[] := '{}';
begin
  select * into s from public.schedules where id = p_schedule_id for update;
  if not found or s.updated_at <> p_schedule_updated_at then
    raise exception 'Schedule changed during this run';
  end if;
  select * into c from public.campaigns where id = s.campaign_id for update;
  if c.bid <> p_expected_bid or c.status <> p_expected_status then
    raise exception 'Campaign changed during this run';
  end if;

  if c.bid <> p_bid then notes := notes || 'Bid changed'::text; end if;
  if c.status <> p_status then
    notes := notes || (case when p_status = 'paused' then 'Campaign turned off' else 'Campaign turned on' end);
  end if;
  if c.daily_budget <> p_budget then
    notes := notes || ('Daily budget ₹' || c.daily_budget || ' to ₹' || p_budget);
  end if;

  update public.campaigns set bid = p_bid, status = p_status, daily_budget = p_budget where id = c.id;

  if p_snapshot is null then
    delete from public.campaign_state where campaign_id = c.id;
  else
    insert into public.campaign_state (campaign_id, user_id, original_bid, original_status, original_budget, paused_by_app)
    values (c.id, c.user_id, (p_snapshot->>'original_bid')::numeric, p_snapshot->>'original_status',
            (p_snapshot->>'original_budget')::numeric, (p_snapshot->>'paused_by_app')::boolean)
    on conflict (campaign_id) do update set paused_by_app = excluded.paused_by_app, updated_at = now();
  end if;

  if p_final_state is not null then
    update public.schedules set state = p_final_state where id = s.id;
    notes := notes || (case when p_final_state = 'ended' then 'End date passed: originals restored'
                            else 'Stopped: originals restored' end);
  end if;

  if cardinality(notes) = 0 then return false; end if;

  insert into public.activity_log (user_id, campaign_id, campaign_name, old_bid, new_bid, note, status, attempts)
  values (c.user_id, c.id, c.name, c.bid, p_bid, array_to_string(notes, '; '), 'simulated', p_attempts);
  return true;
end $$;

-- True only for the first caller in each 5-minute window.
create function public.claim_scheduler_run() returns timestamptz
language sql set search_path = '' as $$
  insert into public.scheduler_runs (bucket)
  values (to_timestamp(floor(extract(epoch from now()) / 300) * 300))
  on conflict (bucket) do nothing
  returning bucket
$$;

-- CSV import: replaces whatever was stored for each (date, campaign) in the file.
create function public.import_report(p_rows jsonb) returns int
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
  on conflict (user_id, name) do nothing;
  return n;
end $$;

-- Amazon secrets: only the Edge Function (service_role) can write them; nothing can read them back.
create function public.save_amazon_secret(p_user_id uuid, p_kind text, p_value text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  secret_name text := 'amazon:' || p_user_id || ':' || p_kind;
  secret_id uuid;
begin
  if p_kind not in ('client_secret','refresh_token') or coalesce(p_value, '') = '' then
    raise exception 'Invalid secret';
  end if;
  select id into secret_id from vault.secrets where name = secret_name;
  if secret_id is null then
    perform vault.create_secret(p_value, secret_name, 'Dayparting Scheduler Amazon credential');
  else
    perform vault.update_secret(secret_id, p_value);
  end if;
  insert into public.amazon_settings (user_id) values (p_user_id) on conflict (user_id) do nothing;
  update public.amazon_settings set
    has_client_secret = has_client_secret or p_kind = 'client_secret',
    has_refresh_token = has_refresh_token or p_kind = 'refresh_token',
    updated_at = now()
  where user_id = p_user_id;
end $$;

create function public.clear_amazon_secrets(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where name in
    ('amazon:' || p_user_id || ':client_secret', 'amazon:' || p_user_id || ':refresh_token');
  update public.amazon_settings set has_client_secret = false, has_refresh_token = false, updated_at = now()
  where user_id = p_user_id;
end $$;

revoke execute on function public.apply_campaign_change(uuid,timestamptz,numeric,text,numeric,text,numeric,jsonb,text,int),
  public.claim_scheduler_run(), public.import_report(jsonb),
  public.save_amazon_secret(uuid,text,text), public.clear_amazon_secrets(uuid)
  from public, anon, authenticated;

grant execute on function public.import_report(jsonb) to authenticated;
grant execute on function public.apply_campaign_change(uuid,timestamptz,numeric,text,numeric,text,numeric,jsonb,text,int),
  public.claim_scheduler_run(), public.save_amazon_secret(uuid,text,text), public.clear_amazon_secrets(uuid)
  to service_role;
