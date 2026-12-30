import { expect, it } from 'vitest'
import { DEFAULT_SLOTS, DEFAULTS } from '../supabase/functions/_shared/engine.ts'
import type { Campaign, Schedule } from '../src/lib/data.ts'
import { currentSchedule, scheduleRows } from '../src/lib/scheduleRows.ts'

const rules = { ...DEFAULTS, slots: DEFAULT_SLOTS, start_date: '2026-12-01', end_date: '2026-12-31' }
const c = (id: string, bid: number, daily_budget: number) => ({ id, name: id, bid, daily_budget }) as Campaign
const s = (id: string, campaign_id: string, start_date: string, end_date: string, state = 'active') =>
  ({ id, campaign_id, start_date, end_date, state, base_bid: 20, daily_budget: 900 }) as Schedule

it('picks the running schedule, else the next, else the latest', () => {
  const list = [s('old', 'a', '2026-01-01', '2026-01-31', 'ended'), s('next', 'a', '2027-01-01', '2027-01-31'), s('now', 'a', '2026-12-01', '2026-12-31')]
  expect(currentSchedule(list, 'a', '2026-12-30')?.id).toBe('now')
  expect(currentSchedule(list.slice(0, 2), 'a', '2026-12-30')?.id).toBe('next')
  expect(currentSchedule(list.slice(0, 1), 'a', '2026-12-30')?.id).toBe('old')
})

it('replaces only on the same dates, adds otherwise, skips when two clash', () => {
  const saved = [s('b1', 'b', '2026-12-15', '2027-01-15'), s('d1', 'd', '2027-02-01', '2027-02-28'),
    s('e1', 'e', '2026-12-01', '2026-12-10'), s('e2', 'e', '2026-12-20', '2026-12-25')]
  const out = scheduleRows(rules, [c('a', 0.5, 100), c('b', 26, 700), c('d', 9, 50), c('e', 9, 50)], saved, true, '2026-12-30')
  expect(out.rows.map((r) => [r.campaign_id, (r as { id?: string }).id, r.base_bid, r.max_bid, r.daily_budget]))
    .toEqual([['a', undefined, 1, 15, 100], ['b', 'b1', 20, 20, 900], ['d', undefined, 20, 20, 900]])
  expect([out.replaced, out.skipped]).toEqual([1, ['e']])
  expect(scheduleRows(rules, [c('b', 26, 700)], saved, false, '2026-12-30').rows[0].base_bid).toBe(10)
})
