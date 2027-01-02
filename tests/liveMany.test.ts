import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const bids: Record<string, number> = { K1: 4, K2: 5 }
let lists = 0
const signedIn: string[] = []
vi.mock('../supabase/functions/_shared/credentials.ts', () => ({ loadCredentials: async () => ({ credentials: { profileId: 'P' }, missing: [] }) }))
const states: Record<string, string> = {}
vi.mock('../supabase/functions/_shared/amazonLive.ts', () => ({
  connect: async (c: { profileId: string }) => (signedIn.push(c.profileId), {
    change: async (c: { id: string; state: string }) => { states[c.id] = c.state },
    campaigns: async () => { lists++; return ['1', '2'].map((n) => ({ id: 'A' + n, name: 'n' + n, state: states['A' + n] ?? 'ENABLED' })) },
    details: async (id: string) => ({ ads: [], adGroups: [], targets: [{ id: 'K' + id[1], label: 'x', state: 'ENABLED', negative: false, bid: bids['K' + id[1]] }] }),
    setBids: async (_: string, __: string, list: { id: string; bid: number }[]) => { for (const b of list) bids[b.id] = b.bid; return new Map() },
  }),
}))

type Row = Record<string, unknown>
/** Just enough of the database client for the live code. */
function fakeDb(tables: Record<string, Row[]>) {
  return { from(name: string) {
    const filters: ((r: Row) => boolean)[] = []
    let patch: object | undefined, insert: Row | undefined, del = false, one = false
    const run = () => {
      const all = (tables[name] ??= [])
      if (insert) {
        if (name === 'live_trial' && all.some((r) => r.campaign_id === insert!.campaign_id)) return { error: { code: '23505', message: 'dup' } }
        all.push({ items: {}, wanted: true, paused_by_app: false, ...insert }); return { error: null }
      }
      const hit = all.filter((r) => filters.every((f) => f(r)))
      if (patch) hit.forEach((r) => Object.assign(r, patch))
      if (del) tables[name] = all.filter((r) => !hit.includes(r))
      const data = hit.map((r) => ({ ...r, campaigns: tables.campaigns.find((c) => c.id === r.campaign_id) }))
      return { data: one ? data[0] ?? null : data, error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, or: () => q,
      lte: (k: string, v: string) => { filters.push((r) => r[k] === undefined || String(r[k]) <= v); return q },
      gte: (k: string, v: string) => { filters.push((r) => r[k] === undefined || String(r[k]) >= v); return q },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q },
      update: (p: object) => { patch = p; return q }, delete: () => { del = true; return q },
      insert: (r: Row) => { insert = r; return q }, maybeSingle: () => { one = true; return q },
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    }
    return q
  } }
}

it('turns several campaigns live, works on each, and stops one without touching the other', async () => {
  const { runLive, startTrials } = await import('../supabase/functions/_shared/liveStore.ts')
  const schedule = (n: string) => ({ user_id: 'u', campaign_id: 'c' + n, state: 'active', start_date: '2000-01-01', end_date: '2999-01-01', days: [0, 1, 2, 3, 4, 5, 6],
    base_bid: 4, max_bid: 20, daily_budget: 500, auto_off: false, off_time: '00:00', on_time: '03:00', slots: [{ start: '09:00', end: '18:00', action: 'increase', percent: 10 }] })
  const tables: Record<string, Row[]> = {
    campaigns: ['1', '2'].map((n) => ({ id: 'c' + n, user_id: 'u', name: 'n' + n, profile_id: 'P' })),
    schedules: [schedule('1'), schedule('2')], live_trial: [], activity_log: [],
  }
  const db = fakeDb(tables)
  vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00+05:30'), toFake: ['Date'] })
  expect(await startTrials(db, 'u', ['c1', 'c2', 'missing'])).toEqual({ started: 2, problems: ['Campaign not found'] })
  lists = 0
  expect(await runLive(db, 'u')).toBe(0)
  expect([bids.K1, bids.K2, lists]).toEqual([4.4, 5.5, 1])
  tables.live_trial.find((r) => r.campaign_id === 'c1')!.wanted = false
  await runLive(db, 'u')
  expect([bids.K1, bids.K2, tables.live_trial.map((r) => r.campaign_id)]).toEqual([4, 5.5, ['c2']])
  vi.useRealTimers()
})

it('goes live by itself only when ticked and the start date has come, and only once', async () => {
  const { startDue } = await import('../supabase/functions/_shared/liveStore.ts')
  const schedule = (n: string, over: Row = {}) => ({ id: 's' + n, user_id: 'u', campaign_id: 'c' + n, state: 'active', auto_live: true, start_date: '2027-01-01', end_date: '2027-01-30', ...over })
  const tables: Record<string, Row[]> = {
    campaigns: ['1', '2', '3'].map((n) => ({ id: 'c' + n, user_id: 'u', name: 'n' + n, profile_id: 'P' })),
    schedules: [schedule('1'), schedule('2', { auto_live: false }), schedule('3')], live_trial: [], activity_log: [],
  }
  const db = fakeDb(tables)
  await startDue(db, new Date('2026-12-31T23:55:00+05:30'))
  expect(tables.live_trial).toEqual([])
  await startDue(db, new Date('2027-01-01T00:05:00+05:30'))
  expect(tables.live_trial.map((r) => r.campaign_id)).toEqual(['c1'])
  expect(tables.schedules.map((s) => [s.auto_live, s.auto_live_note])).toEqual([[false, null], [false, undefined], [true, 'not found on Amazon']])
  tables.live_trial = []
  await startDue(db, new Date('2027-01-01T00:10:00+05:30'))
  expect(tables.live_trial).toEqual([])
})

it('keeps a campaign paused until the start date, then hands it to live, or switches it on if unticked', async () => {
  const { holdStep, startDue } = await import('../supabase/functions/_shared/liveStore.ts')
  const schedule = (n: string) => ({ id: 's' + n, user_id: 'u', campaign_id: 'c' + n, state: 'active', auto_live: true, hold: true, hold_paused: false, start_date: '2027-01-01', end_date: '2027-01-30' })
  const tables: Record<string, Row[]> = {
    campaigns: ['1', '2'].map((n) => ({ id: 'c' + n, user_id: 'u', name: 'n' + n, profile_id: 'P' })),
    schedules: [schedule('1'), schedule('2')], live_trial: [], activity_log: [],
  }
  const db = fakeDb(tables)
  const eve = new Date('2026-12-31T19:00:00+05:30'), morning = new Date('2027-01-01T00:05:00+05:30')
  await holdStep(db, 'u', eve)
  expect([states.A1, states.A2, tables.schedules.map((s) => s.hold_paused)]).toEqual(['PAUSED', 'PAUSED', [true, true]])
  // Switched on by hand on Amazon: paused again.
  states.A1 = 'ENABLED'
  await holdStep(db, 'u', eve)
  expect(states.A1).toBe('PAUSED')
  // Unticked: back on.
  tables.schedules[1].hold = false
  await holdStep(db, 'u', eve)
  expect([states.A2, tables.schedules[1].hold_paused]).toEqual(['ENABLED', false])
  // Start date: stays paused, goes live, and the live code is told that the app paused it.
  await holdStep(db, 'u', morning)
  expect(states.A1).toBe('PAUSED')
  tables.schedules[1].auto_live = false
  await startDue(db, morning)
  expect(tables.live_trial.map((r) => [r.campaign_id, r.paused_by_app])).toEqual([['c1', true]])
  expect([tables.schedules[0].hold, tables.schedules[0].hold_paused]).toEqual([false, false])
})

it('works on each campaign under its own profile, not the one selected', async () => {
  const { runLive } = await import('../supabase/functions/_shared/liveStore.ts')
  const tables: Record<string, Row[]> = {
    campaigns: [{ id: 'c1', user_id: 'u', name: 'n1', profile_id: 'OTHER' }], schedules: [], activity_log: [],
    live_trial: [{ user_id: 'u', campaign_id: 'c1', amazon_campaign_id: 'A1', wanted: false, paused_by_app: false, items: {} }],
  }
  signedIn.length = 0
  // The selected profile in this test is "P".
  expect(await runLive(fakeDb(tables), 'u')).toBe(0)
  expect(signedIn).toEqual(['OTHER'])
})

it('SQL 013: existing schedules stay unticked', async () => {
  const db = new PGlite()
  await db.exec(`create table public.schedules (id int); insert into public.schedules values (1);`)
  await db.exec(readFileSync('supabase/migrations/013_hold_until_start.sql', 'utf8'))
  expect((await db.query('select * from public.schedules')).rows).toEqual([{ id: 1, hold: false, hold_paused: false }])
}, 60000)

it('SQL 012: existing schedules stay unticked', async () => {
  const db = new PGlite()
  await db.exec(`create table public.schedules (id int); insert into public.schedules values (1);`)
  await db.exec(readFileSync('supabase/migrations/012_auto_live.sql', 'utf8'))
  expect((await db.query('select * from public.schedules')).rows).toEqual([{ id: 1, auto_live: false, auto_live_note: null }])
}, 60000)

it('SQL 008: one row per campaign, existing rows kept', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
    create table public.campaigns (id uuid primary key);
    insert into auth.users values ('00000000-0000-0000-0000-00000000000a');
    insert into public.campaigns values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');`)
  const add = (n: number) => `insert into public.live_trial (user_id, campaign_id, amazon_campaign_id) values ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000${n}', 'A')`
  await db.exec(readFileSync('supabase/migrations/007_live_trial.sql', 'utf8'))
  await db.exec(add(1))
  await db.exec(readFileSync('supabase/migrations/008_live_many.sql', 'utf8'))
  await db.exec(add(2))
  await expect(db.exec(add(2))).rejects.toThrow(/duplicate/)
  expect((await db.query('select * from public.live_trial')).rows.length).toBe(2)
}, 60000)
