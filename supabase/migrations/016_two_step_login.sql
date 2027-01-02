-- Two-step login: signed-in users can read or change data only after entering their
-- authenticator code (the login token then says aal2). The scheduler and other server
-- jobs use service_role and are not affected.
-- Apply only AFTER the website with the code screen is uploaded and the Edge Functions are deployed.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format(
      'create policy two_step_only on public.%I as restrictive for all to authenticated
         using ((select auth.jwt() ->> ''aal'') = ''aal2'')
         with check ((select auth.jwt() ->> ''aal'') = ''aal2'')', t.tablename);
  end loop;
end $$;

-- Lost phone (run by hand for that one user, then they set up again at next login):
--   delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'name@dayparting.local');
