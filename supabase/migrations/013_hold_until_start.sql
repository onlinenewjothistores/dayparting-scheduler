-- "Keep paused until the start date", ticked per schedule.
-- Adds two columns. No existing data is changed: every schedule starts unticked.
begin;

alter table public.schedules add column hold boolean not null default false;
alter table public.schedules add column hold_paused boolean not null default false;  -- the app paused it for this

commit;
