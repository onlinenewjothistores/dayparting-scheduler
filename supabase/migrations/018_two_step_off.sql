-- Two-step login switched off: removes the rule added by 016. The owner-only rules on every
-- table stay. To switch it back on, run 016_two_step_login.sql again.
do $$
declare t record;
begin
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'two_step_only' loop
    execute format('drop policy two_step_only on public.%I', t.tablename);
  end loop;
end $$;
