import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const bids: Record<string, number> = { K1: 4, K2: 5 }
let lists = 0
vi.mock('../supabase/functions/_shared/credentials.ts', () => ({ loadCredentials: async () => ({ credentials: { profileId: 'P' }, missing: [] }) }))
vi.mock('../supabase/functions/_shared/amazonLive.ts', () => ({
  connect: async () => ({
    campaigns: async () => { lists++; return ['1', '2'].map((n) => ({ id: 'A' + n, name: 'n' + n, state: 'ENABLED' })) },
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
      select: () => q, order: () => q, or: () => q, lte: () => q, gte: () => q,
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
