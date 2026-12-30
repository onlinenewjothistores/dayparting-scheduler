// Runs the real migration in an in-memory Postgres (PGlite) with a minimal
// stand-in for Supabase's auth and vault schemas, then drives the runner.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_SLOTS } from '../supabase/functions/_shared/engine.ts'
import { runSchedules, type Job, type Store } from '../supabase/functions/_shared/runner.ts'

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'
let db: PGlite

const STUBS = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  create schema vault;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text);
  create function vault.create_secret(s text, n text, d text default '') returns uuid language sql as
    $$ insert into vault.secrets (name, secret) values (n, s) returning id $$;
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  create function vault.update_secret(i uuid, s text) returns void language sql as
    $$ update vault.secrets set secret = s where id = i $$;
`

async function as<T = Record<string, unknown>>(role: 'authenticated' | 'service_role' | 'anon', uid: string, sql: string, params: unknown[] = []) {
  await db.exec(`set role ${role}; select set_config('request.uid', '${uid}', false);`)
  try { return (await db.query<T>(sql, params)).rows }
  finally { await db.exec('reset role') }
}

const store: Store = {
  async load(userId) {
    const rows = await as<any>('service_role', '', `
      select s.*, s.updated_at::text as stamp, s.start_date::text as sd, s.end_date::text as ed,
             c.name, c.bid, c.status, c.daily_budget as live_budget, to_jsonb(cs) as snap
      from schedules s join campaigns c on c.id = s.campaign_id
      left join campaign_state cs on cs.campaign_id = c.id
      where s.state in ('active','stopping') and ($1::uuid is null or s.user_id = $1) order by s.id`, [userId ?? null])
    return rows.map((r): Job => ({
      schedule_id: r.id, user_id: r.user_id, campaign_id: r.campaign_id, campaign_name: r.name, updated_at: r.stamp,
      rules: { start_date: r.sd, end_date: r.ed, days: r.days, base_bid: +r.base_bid, max_bid: +r.max_bid,
        daily_budget: +r.daily_budget, auto_off: r.auto_off, off_time: r.off_time, on_time: r.on_time, slots: r.slots, state: r.state },
      live: { bid: +r.bid, status: r.status, daily_budget: +r.live_budget },
      snapshot: r.snap && { ...r.snap, original_bid: +r.snap.original_bid, original_budget: +r.snap.original_budget },
    }))
  },
  async apply(j, n, attempts) {
    const [row] = await as<{ r: boolean }>('service_role', '', 'select apply_campaign_change($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r',
      [j.schedule_id, j.updated_at, j.live.bid, j.live.status, n.bid, n.status, n.daily_budget,
        n.snapshot && JSON.stringify(n.snapshot), n.finalState, attempts])
    return row.r
  },
  async logFailure(j, bid, error, attempts) {
    await as('service_role', '', `insert into activity_log (user_id,campaign_id,campaign_name,old_bid,new_bid,note,status,error,attempts)
      values ($1,$2,$3,$4,$5,'failed','failed',$6,$7)`, [j.user_id, j.campaign_id, j.campaign_name, j.live.bid, bid, error, attempts])
  },
}

const run = (ist: string) => runSchedules(store, { now: new Date(`${ist}:00+05:30`), wait: async () => {} })
const campaign = async () => (await as<any>('authenticated', A, `select bid::float, status, daily_budget::float from campaigns where name='One'`))[0]

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUBS)
  await db.exec(readFileSync('supabase/migrations/001_schema.sql', 'utf8').replace(/create extension[^;]+;/, ''))
  await db.exec(readFileSync('supabase/migrations/002_amazon_api.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/003_profiles.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/004_schedule_rules.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/005_calendar_and_rupee_slots.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/006_multiple_schedules.sql', 'utf8'))
  await db.exec(`insert into auth.users values ('${A}'), ('${B}')`)
  const [c] = await as<{ id: string }>('authenticated', A, `insert into campaigns (name,bid,daily_budget) values ('One',7,300) returning id`)
  await as('authenticated', A, `insert into schedules (campaign_id,start_date,end_date,slots) values ($1,'2026-12-01','2026-12-31',$2)`,
    [c.id, JSON.stringify(DEFAULT_SLOTS)])
}, 60_000)

describe('database', () => {
  it('has row level security on every table', async () => {
    const { rows } = await db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind='r' and not relrowsecurity`)
    expect(rows).toEqual([])
  })

  it('pauses, logs once, resumes and restores', async () => {
    expect(await run('2026-12-15T00:05')).toEqual({ checked: 1, changes: 1, failures: 0 })
    expect(await campaign()).toEqual({ bid: 8, status: 'paused', daily_budget: 500 })
    expect((await run('2026-12-15T00:10')).changes).toBe(0)
    await run('2026-12-15T03:00')
    expect(await campaign()).toEqual({ bid: 13, status: 'enabled', daily_budget: 500 })
    await run('2027-01-01T00:00')
    expect(await campaign()).toEqual({ bid: 7, status: 'enabled', daily_budget: 300 })
    const log = await as<any>('authenticated', A, 'select note, status from activity_log order by id')
    expect(log).toHaveLength(3)
    expect(log[2].note).toContain('originals restored')
    expect((await run('2027-01-01T00:05')).checked).toBe(0)
  })

  it('rejects a stale write, then retries and logs failures', async () => {
    await as('authenticated', A, `update schedules set state='active'`)
    const [job] = await store.load()
    await as('authenticated', A, `update schedules set base_bid = 11`)
    await expect(store.apply(job, { bid: 1, status: 'enabled', daily_budget: 1, snapshot: null, finalState: null }, 1)).rejects.toThrow(/changed/)
    let tries = 0
    const broken: Store = { ...store, apply: async () => { tries++; throw new Error('boom') } }
    expect(await runSchedules(broken, { now: new Date('2026-12-15T12:00+05:30'), wait: async () => {} })).toMatchObject({ failures: 1 })
    expect(tries).toBe(3)
    const [last] = await as<any>('authenticated', A, 'select status, error, attempts from activity_log order by id desc limit 1')
    expect(last).toEqual({ status: 'failed', error: 'boom', attempts: 3 })
  })

  it('allows only one cron run per 5-minute window', async () => {
    const first = await as<{ b: unknown }>('service_role', '', 'select claim_scheduler_run() as b')
    const second = await as<{ b: unknown }>('service_role', '', 'select claim_scheduler_run() as b')
    expect(first[0].b).not.toBeNull()
    expect(second[0].b).toBeNull()
  })

  it('hides one user from another and blocks forbidden writes', async () => {
    for (const t of ['campaigns', 'schedules', 'activity_log', 'campaign_state'])
      expect(await as('authenticated', B, `select * from ${t}`)).toEqual([])
    const [c] = await as<{ id: string }>('authenticated', A, 'select id from campaigns limit 1')
    await expect(as('authenticated', B, `insert into schedules (campaign_id,start_date,end_date) values ($1,'2026-12-01','2026-12-02')`, [c.id])).rejects.toThrow()
    await expect(as('authenticated', A, `update campaigns set bid = 99`)).rejects.toThrow(/permission denied/)
    await expect(as('authenticated', A, `insert into activity_log (user_id,campaign_name,status) values ('${A}','x','success')`)).rejects.toThrow(/permission denied/)
    await expect(as('anon', '', 'select * from campaigns')).rejects.toThrow(/permission denied/)
  })

  it('keeps Amazon secrets out of reach of the browser role', async () => {
    await expect(as('authenticated', A, `select save_amazon_secret('${A}','client_secret','s')`)).rejects.toThrow(/permission denied/)
    await expect(as('authenticated', A, 'select * from vault.secrets')).rejects.toThrow(/permission denied/)
    await as('service_role', '', `select save_amazon_secret('${A}','client_secret','one')`)
    await as('service_role', '', `select save_amazon_secret('${A}','client_secret','two')`)
    const [s] = await as<any>('authenticated', A, 'select has_client_secret, has_refresh_token from amazon_settings')
    expect(s).toEqual({ has_client_secret: true, has_refresh_token: false })
    expect((await db.query('select secret from vault.secrets')).rows).toEqual([{ secret: 'two' }])
    await expect(as('authenticated', A, `select get_amazon_secrets('${A}')`)).rejects.toThrow(/permission denied/)
    const [r] = await as<any>('service_role', '', `select get_amazon_secrets('${A}') as s`)
    expect(r.s).toEqual({ client_secret: 'two' })
  })

  it('imports a CSV, replacing the same day and adding new campaigns', async () => {
    const rows = (hour: number | null) => JSON.stringify([{ date: '2026-12-01', hour, campaign_name: 'FromCSV', impressions: 1, clicks: 1, spend: 1, orders: 0, sales: 0 }])
    await as('authenticated', A, 'select import_report($1)', [rows(null)])
    await as('authenticated', A, 'select import_report($1)', [rows(5)])
    expect(await as('authenticated', A, 'select hour from report_rows')).toEqual([{ hour: 5 }])
    expect(await as('authenticated', A, `select source from campaigns where name='FromCSV'`)).toEqual([{ source: 'csv' }])
    expect(await as('authenticated', B, 'select * from report_rows')).toEqual([])
  })
})

describe('two Amazon profiles', () => {
  const C = '00000000-0000-0000-0000-00000000000c'
  const row = JSON.stringify([{ date: '2026-12-28', hour: null, campaign_name: 'Same', impressions: 1, clicks: 1, spend: 1, orders: 0, sales: 0 }])
  const use = (p: string) => db.query('update amazon_settings set profile_id=$1 where user_id=$2', [p, C])
  const seen = async () => (await as<{ c: number; r: number; s: number }>('authenticated', C,
    'select (select count(*)::int from campaigns) c, (select count(*)::int from report_rows) r, (select count(*)::int from schedules) s'))[0]

  it('keeps campaigns, reports and schedules apart', async () => {
    await db.query('insert into auth.users values ($1)', [C])
    await db.query("insert into amazon_settings (user_id, profile_id) values ($1, '111')", [C])
    await as('authenticated', C, 'select import_report($1::jsonb)', [row])
    const [mine] = await as<{ id: string }>('authenticated', C, 'select id from campaigns')
    await as('authenticated', C, "insert into schedules (campaign_id,start_date,end_date) values ($1,'2026-12-01','2026-12-31')", [mine.id])

    await use('222')
    expect(await seen()).toEqual({ c: 0, r: 0, s: 0 })
    await as('authenticated', C, 'select import_report($1::jsonb)', [row])
    expect(await seen()).toEqual({ c: 1, r: 1, s: 0 })
    await expect(as('authenticated', C, "insert into schedules (campaign_id,start_date,end_date) values ($1,'2026-12-01','2026-12-31')", [mine.id])).rejects.toThrow()

    await use('111')
    expect(await seen()).toEqual({ c: 1, r: 1, s: 1 })
  })
})
