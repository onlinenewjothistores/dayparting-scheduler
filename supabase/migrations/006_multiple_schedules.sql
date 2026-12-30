-- Several schedules per campaign, each with its own dates.
-- No existing data is changed.
begin;

alter table public.schedules drop constraint schedules_campaign_id_key;
create index schedules_campaign on public.schedules (campaign_id);

-- Running and upcoming schedules of one campaign may not share a date.
create function public.no_overlapping_schedules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.state not in ('active','stopping') then return new; end if;
  -- Two saves at the same moment wait for each other.
  perform pg_advisory_xact_lock(hashtextextended(new.campaign_id::text, 0));
  if exists (select 1 from public.schedules s
             where s.campaign_id = new.campaign_id and s.id <> new.id and s.state in ('active','stopping')
               and s.start_date <= new.end_date and s.end_date >= new.start_date) then
    raise exception 'These dates overlap another schedule of this campaign';
  end if;
  return new;
end $$;
revoke execute on function public.no_overlapping_schedules() from public, anon;
create trigger schedules_no_overlap before insert or update of campaign_id, start_date, end_date, state
  on public.schedules for each row execute function public.no_overlapping_schedules();

-- A schedule can be deleted only if it has not started, or is already finished.
create policy own_delete on public.schedules for delete to authenticated
  using (user_id = (select auth.uid()) and (state in ('stopped','ended')
    or (state = 'active' and start_date > (now() at time zone 'Asia/Kolkata')::date)));
grant delete on public.schedules to authenticated;

commit;
