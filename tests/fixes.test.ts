// One block per audit fix. Amazon and Supabase are mocked; the database is in memory.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { secretSettings } from '../build-guard.ts'
import { hourlyClashes, parseReport, parseSheets } from '../src/lib/csv.ts'
import type { Credentials } from '../supabase/functions/_shared/amazon.ts'
import { connect } from '../supabase/functions/_shared/amazonLive.ts'
import { DEFAULT_SLOTS, DEFAULTS, istNow, plan, slotBid, validate, type Slot } from '../supabase/functions/_shared/engine.ts'
import { bidProblem } from '../supabase/functions/_shared/limits.ts'
import { loginProblem } from '../supabase/functions/_shared/account.ts'
import { runSchedules } from '../supabase/functions/_shared/runner.ts'

const rules = { ...DEFAULTS, slots: DEFAULT_SLOTS, start_date: '2026-12-01', end_date: '2026-12-31', state: 'active' as const }
const at = (date: string, time: string) => istNow(new Date(`${date}T${time}:00+05:30`))

describe('1. summary reports are refused', () => {
  const head = 'Start Date,End Date,Campaign Name,Clicks,Spend'
  it('rejects the whole file when the dates differ', () => {
    const r = parseReport(`${head}\n"Nov 29, 2026","Dec 28, 2026",A,100,5000\n"Dec 01, 2026","Dec 01, 2026",B,1,1`)
    expect(r.rows).toEqual([])
    expect(r.errors[0]).toMatch('daily report')
    expect(parseSheets([{ data: [head.split(','), ['2026-11-29', '2026-12-28', 'A', 1, 1]] }]).errors[0]).toMatch('daily report')
  })
  it('accepts a daily report that has both columns', () => {
    expect(parseReport(`${head}\n2026-12-01,2026-12-01,A,1,2`).rows).toHaveLength(1)
  })
})

describe('2. unselected days', () => {
  const live = { bid: 7.25, status: 'enabled' as const, daily_budget: 300 }
  it('gives back the original bid and budget, then applies again on a selected day', () => {
    const r = { ...rules, days: [1] } // Mondays
    const mon = plan(r, live, null, at('2026-12-07', '05:00'))!
    expect(mon).toMatchObject({ bid: 13, daily_budget: 500 })
    const thu = plan(r, mon, mon.snapshot, at('2026-12-10', '12:00'))!
    expect(thu).toMatchObject({ bid: 7.25, daily_budget: 300, status: 'enabled' })
    expect(plan(r, thu, thu.snapshot, at('2026-12-14', '05:00'))).toMatchObject({ bid: 13, daily_budget: 500 })
  })
})

describe('3. live bid edits (mocked Amazon)', () => {
  const creds: Credentials = { region: 'EU', clientId: 'c', clientSecret: 's', refreshToken: 'r', profileId: '1' }
  const updates: unknown[] = []
  const http = (async (url: string) => {
    const path = url.split('/adsApi/v1/')[1]
    if (!path) return Response.json({ access_token: 'T' })
    if (path === 'query/campaigns') return Response.json({ campaigns: [{ campaignId: 'C1', name: 'n', state: 'ENABLED', budgets: [{ recurrenceTimePeriod: 'DAILY', budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: 1000 } } } }] }] })
    if (path === 'query/adGroups') return Response.json({ adGroups: [{ adGroupId: 'G1', campaignId: 'C1', name: 'g', state: 'ENABLED', bid: { defaultBid: 5 } }] })
    updates.push(path)
    return Response.json({ success: [{ index: 0 }] })
  }) as typeof fetch
  const edit = async (bid: number, limits = {}) => (await connect(creds, http)).change({ kind: 'adGroup', id: 'G1', campaignId: 'C1', bid }, limits)

  it('server refuses too high, too low and unconfirmed large increases', async () => {
    await expect(edit(1000, { confirmedLarge: true })).rejects.toThrow('maximum')
    await expect(edit(20, { maxBid: 18, confirmedLarge: true })).rejects.toThrow('maximum')
    await expect(edit(0.5)).rejects.toThrow('at least')
    await expect(edit(8)).rejects.toThrow('second confirmation')
    expect(updates).toEqual([])
  })
  it('allows a small change, and a large one once confirmed', async () => {
    await edit(6); await edit(8, { confirmedLarge: true })
    expect(updates).toHaveLength(2)
  })
  it('always lets a high bid be lowered', () => expect(bidProblem(40, 30, 15, false)).toBe(''))
})

describe('4. broken slots are not applied by the server', () => {
  it('logs a failure and changes nothing', async () => {
    let applied = 0
    const logged: string[] = []
    const job: any = { schedule_id: 's', user_id: 'u', campaign_id: 'c', campaign_name: 'n', updated_at: 't', snapshot: null,
      live: { bid: 10, status: 'enabled', daily_budget: 500 }, rules: { ...rules, slots: [null, { start: 'xx' }] } }
    const res = await runSchedules({ load: async () => [job], apply: async () => { applied++; return true },
      logFailure: async (_j, _b, m) => { logged.push(m) } }, { now: new Date('2026-12-10T05:00:00+05:30') })
    expect({ applied, failures: res.failures }).toEqual({ applied: 0, failures: 1 })
    expect(logged[0]).toMatch('Schedule not applied')
  })
})

describe('4 and 6. database rules', () => {

  let db: PGlite
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.schedules (id serial, slots jsonb not null, base_bid numeric not null);
      grant all on public.schedules to authenticated; grant usage on sequence schedules_id_seq to authenticated;`)
    await db.exec(readFileSync('supabase/migrations/004_schedule_rules.sql', 'utf8'))
    await db.exec('set role authenticated')
  })
  const save = (slots: unknown, base = 10) =>
    db.query('insert into public.schedules (slots, base_bid) values ($1::jsonb, $2)', [JSON.stringify(slots), base])
  const slot = (o: object) => ({ start: '01:00', end: '02:00', action: 'increase', percent: 10, ...o })

  it('accepts the default schedule and an empty list', async () => {
    await save(DEFAULT_SLOTS); await save([])
  })
  it('refuses garbage, overlaps, bad percentages and a base bid under ₹1', async () => {
    for (const bad of [{}, [null], [{ start: 'xx' }], [slot({ start: '25:00' })], [slot({ end: '01:00' })],
      [slot({ action: 'x' })], [slot({ percent: '10' })], [slot({ action: 'decrease', percent: 100 })],
      [slot({ percent: 901 })], [slot({ start: '23:00', end: '02:00' }), slot({})]])
      await expect(save(bad), JSON.stringify(bad)).rejects.toThrow()
    await expect(save([], 0.5)).rejects.toThrow('schedules_min_bid')
  })

})

describe('5. daily file over hourly data', () => {
  const row = (date: string, hour: number | null) => ({ date, hour, campaign_name: 'A', impressions: 0, clicks: 1, spend: 1, orders: 0, sales: 0 })
  it('counts only days where hourly data would be replaced', () => {
    const stored = [row('2026-12-01', 9), row('2026-12-01', 10), row('2026-12-02', 9)]
    expect(hourlyClashes([row('2026-12-01', null)], stored)).toBe(1)
    expect(hourlyClashes([row('2026-12-03', null), row('2026-12-02', 11)], stored)).toBe(0)
  })
})

describe('6. minimum bid', () => {
  it('never rounds a rule down to zero', () => {
    const cut: Slot = { start: '09:00', end: '10:00', action: 'decrease', percent: 99 }
    expect(slotBid(1, 15, cut)).toBe(1)
    expect(validate({ ...rules, base_bid: 0.01, max_bid: 0.01 }).join()).toMatch('at least ₹1')
  })
})

describe('8. current password', () => {
  it('is required to change the password', () => {
    expect(loginProblem('', 'a-long-password', '')).toMatch('current password')
  })
})

describe('9. secret key in website settings', () => {
  it('is detected by name, without repeating the value', () => {
    const jwt = `x.${btoa(JSON.stringify({ role: 'service_role' }))}.y`
    expect(secretSettings({ VITE_A: 'sb_secret_abc', VITE_B: jwt, VITE_C: 'sb_publishable_abc', OTHER: 'sb_secret_abc' })).toEqual(['VITE_A', 'VITE_B'])
  })
})
