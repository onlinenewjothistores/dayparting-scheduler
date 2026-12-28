-- Run AFTER the Edge Functions are deployed. Replace the two placeholders first.
-- Do not commit this file with a real key in it.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
select vault.create_secret('YOUR_SB_SECRET_KEY', 'secret_key'); -- Settings > API Keys, sb_secret_...

select cron.schedule('dayparting-every-5-min', '*/5 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scheduler',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'secret_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$$);

-- Keep run history small.
select cron.schedule('dayparting-cleanup', '30 21 * * *', $$
  delete from public.scheduler_runs where bucket < now() - interval '30 days';
$$);

-- Check:   select * from cron.job_run_details order by start_time desc limit 5;
-- Check:   select status_code, content from net._http_response order by created desc limit 5;
-- Remove:  select cron.unschedule('dayparting-every-5-min');
