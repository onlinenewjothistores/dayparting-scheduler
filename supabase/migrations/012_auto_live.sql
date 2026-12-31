-- "Go live by itself on the start date", ticked per schedule.
-- Adds two columns. No existing data is changed: every schedule starts unticked.
begin;

alter table public.schedules add column auto_live boolean not null default false;
alter table public.schedules add column auto_live_note text;  -- why it could not go live yet

commit;
