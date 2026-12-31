-- Live for several campaigns: one row per campaign instead of one per user.
-- Only the key changes. No data is changed or deleted.
begin;

alter table public.live_trial drop constraint live_trial_pkey;
alter table public.live_trial add primary key (user_id, campaign_id);

commit;
