-- Product (ASIN) figures, and your own lists of brands and product colours.
-- Widens one rule on the table from 010 and adds one new table. No existing data is changed.
begin;

alter table public.term_reports drop constraint term_reports_kind_check;
alter table public.term_reports add constraint term_reports_kind_check
  check (kind in ('keywords', 'searchTerms', 'products'));

create table public.tag_settings (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  profile_id text not null default public.current_profile(),
  own_brands text not null default '' check (length(own_brands) <= 5000),
  competitor_brands text not null default '' check (length(competitor_brands) <= 5000),
  products text not null default '' check (length(products) <= 200000),  -- one "ASIN, colour, name" per line
  primary key (user_id, profile_id)
);
alter table public.tag_settings enable row level security;
revoke all on public.tag_settings from anon, authenticated;
grant select, insert, update on public.tag_settings to authenticated;
grant select, insert, update, delete on public.tag_settings to service_role;
create policy own_profile on public.tag_settings for all to authenticated
  using (user_id = (select auth.uid()) and profile_id = (select public.current_profile()))
  with check (user_id = (select auth.uid()) and profile_id = (select public.current_profile()));

commit;
