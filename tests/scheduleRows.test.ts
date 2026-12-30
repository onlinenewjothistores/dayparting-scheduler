import { expect, it } from 'vitest'
import { DEFAULT_SLOTS, DEFAULTS } from '../supabase/functions/_shared/engine.ts'
import type { Campaign, Schedule } from '../src/lib/data.ts'
import { scheduleRows } from '../src/lib/scheduleRows.ts'

const rules = { ...DEFAULTS, slots: DEFAULT_SLOTS, start_date: '2026-12-01', end_date: '2026-12-31' }
const c = (id: string, bid: number, daily_budget: number) => ({ id, name: id, bid, daily_budget }) as Campaign

it('makes one schedule per ticked campaign', () => {
  const saved = [{ campaign_id: 'b', base_bid: 20, daily_budget: 900 }] as Schedule[]
  const own = scheduleRows(rules, [c('a', 0.5, 100), c('b', 26, 700)], saved, true)
  expect(own.map((r) => [r.base_bid, r.max_bid, r.daily_budget])).toEqual([[1, 15, 100], [20, 20, 900]])
  const same = scheduleRows(rules, [c('a', 7, 100), c('b', 26, 700)], saved, false)
  expect(same.map((r) => [r.base_bid, r.daily_budget])).toEqual([[10, 500], [10, 500]])
})
