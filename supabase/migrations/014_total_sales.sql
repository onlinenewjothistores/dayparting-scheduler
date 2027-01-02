-- Total sales (ads and normal orders) from your Seller Central Business Report, for TACOS.
-- Adds one new table. No existing table or data is changed.
begin;

create table public.total_sales (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  profile_id text not null default public.current_profile(),
  from_date date not null,
  to_date date not null,
  check (to_date >= from_date),
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and length(rows::text) <= 1000000),
  uploaded_at timestamptz not null default now(),
  primary key (user_id, profile_id)  -- one saved report per store; a new upload replaces it
);
alter table public.total_sales enable row level security;
revoke all on public.total_sales from anon, authenticated;
grant select, insert, update on public.total_sales to authenticated;
grant select, insert, update, delete on public.total_sales to service_role;
create policy own_profile on public.total_sales for all to authenticated
  using (user_id = (select auth.uid()) and profile_id = (select public.current_profile()))
  with check (user_id = (select auth.uid()) and profile_id = (select public.current_profile()));

commit;
