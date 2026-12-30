-- The database itself refuses broken schedules. Adds rules only; changes no data.
-- If a saved schedule already breaks them, this stops with an error and changes nothing.

begin;

create function public.valid_slots(slots jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  s jsonb;
  used boolean[] := array_fill(false, array[1440]);
  t constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  a int; b int; m int; p numeric;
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
    if p < 0 or p > 900
       or (s->>'action' <> 'none' and p <= 0)
       or (s->>'action' = 'decrease' and p >= 100) then
      return false;
    end if;
    a := split_part(s->>'start', ':', 1)::int * 60 + split_part(s->>'start', ':', 2)::int;
    b := split_part(s->>'end', ':', 1)::int * 60 + split_part(s->>'end', ':', 2)::int;
    if b <= a then b := b + 1440; end if;   -- crosses midnight
    for m in a .. b - 1 loop
      if used[(m % 1440) + 1] then return false; end if;   -- overlap
      used[(m % 1440) + 1] := true;
    end loop;
  end loop;
  return true;
end $$;
revoke execute on function public.valid_slots(jsonb) from public, anon;
grant execute on function public.valid_slots(jsonb) to authenticated, service_role;

alter table public.schedules add constraint schedules_slots_valid check (public.valid_slots(slots));
alter table public.schedules add constraint schedules_min_bid check (base_bid >= 1);

commit;
