-- Rupee changes in bid slots, and date / month / day-of-month rules.
-- Adds one column and two rule checks. No existing data is changed.
begin;

create or replace function public.valid_slots(slots jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  s jsonb;
  used boolean[] := array_fill(false, array[1440]);
  t constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  a int; b int; m int; p numeric; v numeric;
begin
  if jsonb_typeof(slots) <> 'array' or jsonb_array_length(slots) > 48 then return false; end if;
  for s in select value from jsonb_array_elements(slots) loop
    if jsonb_typeof(s) <> 'object'
       or coalesce(s->>'start', '') !~ t or coalesce(s->>'end', '') !~ t or s->>'start' = s->>'end'
       or coalesce(s->>'action', '') not in ('increase','decrease','none')
       or coalesce(jsonb_typeof(s->'percent'), '') <> 'number' then
      return false;
    end if;
    p := (s->>'percent')::numeric;
    if p < 0 or p > 900 or (s->>'action' = 'decrease' and p >= 100) then return false; end if;
    if s ? 'amount' then                                   -- a change in rupees
      if jsonb_typeof(s->'amount') <> 'number' then return false; end if;
      v := (s->>'amount')::numeric;
      if v <= 0 or v > 100000 or p <> 0 or s->>'action' = 'none' then return false; end if;
    elsif s->>'action' <> 'none' and p <= 0 then
      return false;
    end if;
    a := split_part(s->>'start', ':', 1)::int * 60 + split_part(s->>'start', ':', 2)::int;
    b := split_part(s->>'end', ':', 1)::int * 60 + split_part(s->>'end', ':', 2)::int;
    if b <= a then b := b + 1440; end if;
    for m in a .. b - 1 loop
      if used[(m % 1440) + 1] then return false; end if;
      used[(m % 1440) + 1] := true;
    end loop;
  end loop;
  return true;
end $$;

create function public.valid_calendar(c jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  d jsonb; x jsonb;
  t constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  day constant text := '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';
  first int := 1; last int := 31;
begin
  if jsonb_typeof(c) <> 'object' then return false; end if;
  if c ? 'months' then
    if jsonb_typeof(c->'months') <> 'array' or jsonb_array_length(c->'months') = 0 then return false; end if;
    for x in select value from jsonb_array_elements(c->'months') loop
      if x::text !~ '^([1-9]|1[0-2])$' then return false; end if;
    end loop;
  end if;
  if c ? 'day_from' then
    if (c->'day_from')::text !~ '^([1-9]|[12][0-9]|3[01])$' then return false; end if;
    first := (c->>'day_from')::int;
  end if;
  if c ? 'day_to' then
    if (c->'day_to')::text !~ '^([1-9]|[12][0-9]|3[01])$' then return false; end if;
    last := (c->>'day_to')::int;
  end if;
  if first > last then return false; end if;
  if c ? 'dates' then
    if jsonb_typeof(c->'dates') <> 'array' or jsonb_array_length(c->'dates') > 50 then return false; end if;
    for d in select value from jsonb_array_elements(c->'dates') loop
      if jsonb_typeof(d) <> 'object'
         or coalesce(d->>'from', '') !~ day or coalesce(d->>'to', '') !~ day or d->>'to' < d->>'from'
         or coalesce(jsonb_typeof(d->'off'), '') <> 'boolean' then
        return false;
      end if;
      if not (d->>'off')::boolean and (coalesce(d->>'on_time', '') !~ t or coalesce(d->>'off_time', '') !~ t
         or d->>'on_time' = d->>'off_time') then
        return false;
      end if;
    end loop;
  end if;
  return true;
end $$;
revoke execute on function public.valid_calendar(jsonb) from public, anon;
grant execute on function public.valid_calendar(jsonb) to authenticated, service_role;

alter table public.schedules add column calendar jsonb not null default '{}';
alter table public.schedules add constraint schedules_calendar_valid check (public.valid_calendar(calendar));

commit;
