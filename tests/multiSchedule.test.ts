import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { onePerCampaign, type Job } from '../supabase/functions/_shared/runner.ts'

const job = (id: string, start_date: string, end_date: string, state = 'active', snapshot: object | null = null, campaign_id = 'c') =>
  ({ schedule_id: id, campaign_id, rules: { start_date, end_date, state }, snapshot }) as unknown as Job
const pick = (...jobs: Job[]) => onePerCampaign(jobs, '2026-12-30').map((j) => j.schedule_id)

it('lets only one schedule of a campaign act', () => {
  const now = job('now', '2026-12-01', '2026-12-31'), next = job('next', '2027-01-01', '2027-01-31', 'active', {})
  expect(pick(next, now)).toEqual(['now'])
  expect(pick(now, job('ended', '2026-11-01', '2026-11-30'))).toEqual(['ended'])
  expect(pick(now, job('stop', '2026-11-01', '2026-12-31', 'stopping'))).toEqual(['stop'])
  expect(pick(next)).toEqual(['next']) // gap: give the originals back
  expect(pick(job('later', '2027-01-01', '2027-01-31'))).toEqual([])
  expect(pick(now, job('other', '2026-12-01', '2026-12-31', 'active', null, 'd'))).toEqual(['now', 'other'])
})

it('SQL 006 allows separate dates and refuses overlapping ones', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-00000000000a'::uuid $$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
    create table public.schedules (id uuid primary key default gen_random_uuid(), user_id uuid default auth.uid(),
      campaign_id uuid not null, constraint schedules_campaign_id_key unique (campaign_id),
      start_date date not null, end_date date not null, state text not null default 'active');
    alter table public.schedules enable row level security;
    create policy own on public.schedules for select to authenticated using (true);
    create policy ins on public.schedules for insert to authenticated with check (true);
    grant select, insert, update on public.schedules to authenticated;`)
  await db.exec(readFileSync('supabase/migrations/006_multiple_schedules.sql', 'utf8'))
  await db.exec('set role authenticated')
  const c = '11111111-1111-1111-1111-111111111111'
  const add = (from: string, to: string, state = 'active') =>
    db.query('insert into public.schedules (campaign_id, start_date, end_date, state) values ($1,$2,$3,$4)', [c, from, to, state])
  await add('2020-01-01', '2020-01-31', 'ended')
  await add('2099-01-01', '2099-01-31')
  await add('2099-02-01', '2099-02-28')
  await expect(add('2099-01-31', '2099-02-05')).rejects.toThrow(/overlap/)
  await add('2099-01-15', '2099-01-20', 'stopped') // finished ones do not block
  await add('2000-01-01', '2099-03-01', 'ended')
  await add('2025-01-01', '2025-12-31') // started, still active
  await db.query("delete from public.schedules where state <> 'active' or start_date > '2098-01-01'")
  await db.query("delete from public.schedules where start_date = '2025-01-01'")
  expect((await db.query('select start_date::text as s from public.schedules')).rows).toEqual([{ s: '2025-01-01' }])
}, 60000)
