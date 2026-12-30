-- Live bidding trial: real changes on Amazon for ONE campaign per user.
-- A new table only. No existing table or data is changed.
begin;

create table public.live_trial (
  user_id uuid primary key references auth.users(id) on delete cascade,  -- one campaign at a time
  campaign_id uuid not null references public.campaigns(id) on delete restrict,
  amazon_campaign_id text not null,
  wanted boolean not null default true,      -- false = put everything back, then delete this row
  paused_by_app boolean not null default false,
  items jsonb not null default '{}',         -- the original of every bid that was touched
  last_error text,
  busy_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.live_trial enable row level security;
revoke all on public.live_trial from anon, authenticated;
-- The website can only look. Every change goes through the server function.
grant select on public.live_trial to authenticated;
grant select, insert, update, delete on public.live_trial to service_role;
create policy own_read on public.live_trial for select to authenticated using (user_id = (select auth.uid()));

commit;
