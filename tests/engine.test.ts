import { describe, expect, it } from 'vitest'
import { DEFAULT_SLOTS, DEFAULTS, evaluate, istNow, plan, slotBid, validate, type ScheduleRules } from '../supabase/functions/_shared/engine.ts'
import { parseDate, parseHour, parseReport } from '../src/lib/csv.ts'
import { slotReport } from '../src/lib/summary.ts'

const rules: ScheduleRules = { ...DEFAULTS, slots: DEFAULT_SLOTS, start_date: '2026-12-01', end_date: '2026-12-31' }
/** IST wall-clock time. */
const at = (s: string) => istNow(new Date(`${s}:00+05:30`))
const bidAt = (time: string) => evaluate(rules, at(`2026-12-15T${time}`))

describe('default schedule', () => {
  it.each([
    ['00:00', true, 8], ['02:59', true, 8], ['03:00', false, 13], ['08:59', false, 13],
    ['09:00', false, 10], ['17:59', false, 10], ['18:00', false, 8], ['23:59', false, 8],
  ])('%s off=%s bid=%s', (time, off, bid) => {
    expect(bidAt(time as string)).toMatchObject({ off, bid })
  })
  it('never exceeds the maximum', () => {
    expect(slotBid(10, 15, { start: '00:00', end: '01:00', action: 'increase', percent: 500 })).toBe(15)
  })
  it('converts UTC to IST', () => {
    expect(istNow(new Date('2026-12-14T18:30:00Z'))).toMatchObject({ date: '2026-12-15', minutes: 0 })
  })
  it('gives a midnight-crossing slot to the day it started', () => {
    const fridayOnly = { ...rules, days: [5], auto_off: false } // 2026-12-18 is a Friday
    expect(evaluate(fridayOnly, at('2026-12-19T01:00')).bid).toBe(8)
    expect(evaluate(fridayOnly, at('2026-12-18T01:00')).bid).toBe(10)
  })
})

describe('plan and restore', () => {
  const active = { ...rules, state: 'active' as const }
  const live = { bid: 7, status: 'enabled' as const, daily_budget: 300 }

  it('captures originals, pauses at night, re-enables at 3 AM', () => {
    const night = plan(active, live, null, at('2026-12-15T00:05'))!
    expect(night).toMatchObject({ status: 'paused', daily_budget: 500, snapshot: { original_bid: 7, paused_by_app: true } })
    const morning = plan(active, { ...live, status: 'paused', bid: 8 }, night.snapshot, at('2026-12-15T03:00'))!
    expect(morning).toMatchObject({ status: 'enabled', bid: 13, snapshot: { original_bid: 7, paused_by_app: false } })
  })
  it('never re-enables a campaign the user paused', () => {
    const paused = { ...live, status: 'paused' as const }
    const night = plan(active, paused, null, at('2026-12-15T00:05'))!
    expect(night.snapshot!.paused_by_app).toBe(false)
    expect(plan(active, paused, night.snapshot, at('2026-12-15T09:00'))!.status).toBe('paused')
    expect(plan({ ...active, state: 'stopping' }, paused, night.snapshot, at('2026-12-15T09:00'))!.status).toBe('paused')
  })
  it('does not compound over repeated runs', () => {
    let current = { ...live }
    let snap = null as ReturnType<typeof plan> extends infer P ? (P extends { snapshot: infer S } ? S : never) : never
    for (let i = 0; i < 5; i++) {
      const p = plan(active, current, snap, at('2026-12-15T04:00'))!
      current = { bid: p.bid, status: p.status, daily_budget: p.daily_budget }
      snap = p.snapshot
    }
    expect(current.bid).toBe(13)
  })
  it('restores after the end date, including a pause it made', () => {
    const snapshot = { original_bid: 7, original_status: 'enabled' as const, original_budget: 300, paused_by_app: true }
    expect(plan(active, { bid: 8, status: 'paused', daily_budget: 500 }, snapshot, at('2027-01-01T00:01')))
      .toMatchObject({ bid: 7, status: 'enabled', daily_budget: 300, snapshot: null, finalState: 'ended' })
  })
  it('undoes changes if the start date is moved into the future', () => {
    const snapshot = { original_bid: 7, original_status: 'enabled' as const, original_budget: 300, paused_by_app: true }
    expect(plan({ ...active, start_date: '2026-12-20' }, { bid: 8, status: 'paused', daily_budget: 500 }, snapshot, at('2026-12-15T01:00')))
      .toMatchObject({ bid: 7, status: 'enabled', daily_budget: 300, snapshot: null, finalState: null })
  })
  it('does nothing before the start date or once stopped', () => {
    expect(plan(active, live, null, at('2026-11-30T12:00'))).toBeNull()
    expect(plan({ ...active, state: 'stopped' }, live, null, at('2026-12-15T12:00'))).toBeNull()
  })
})

describe('validation', () => {
  it('accepts the default and rejects overlaps and bad limits', () => {
    expect(validate(rules)).toEqual([])
    expect(validate({ ...rules, slots: [...DEFAULT_SLOTS, { start: '02:00', end: '04:00', action: 'none', percent: 0 }] })).toContain('Time slots overlap.')
    expect(validate({ ...rules, max_bid: 5 }).length).toBe(1)
  })
})

describe('CSV', () => {
  it('reads dates and hours', () => {
    expect([parseDate('2026-12-01'), parseDate('01/12/2026'), parseDate('01 Dec 2026'), parseDate('Dec 01, 2026')])
      .toEqual(Array(4).fill('2026-12-01'))
    expect(parseDate('31/02/2026')).toBeNull()
    expect([parseHour('0'), parseHour('14:00 - 15:00'), parseHour('2 PM'), parseHour('12 AM'), parseHour('24')]).toEqual([0, 14, 14, 0, null])
  })
  it('maps Amazon-style headers, strips ₹ and merges duplicate keys', () => {
    const r = parseReport('Date,Start Time,Campaign Name,Clicks,Spend,7 Day Total Orders (#),7 Day Total Sales (₹)\n' +
      '01/12/2026,09:00,A,2,"₹1,000.50",1,"₹2,000.00"\n01/12/2026,09:00,A,3,₹9.50,0,₹0\nbad,9,A,1,1,0,0\n')
    expect(r.skipped).toBe(1)
    expect(r.rows).toEqual([{ date: '2026-12-01', hour: 9, campaign_name: 'A', impressions: 0, clicks: 5, spend: 1010, orders: 1, sales: 2000 }])
  })
  it('reports missing columns', () => {
    expect(parseReport('a,b\n1,2').errors[0]).toMatch(/Missing column/)
  })
  it('groups hours into slots', () => {
    const base = { date: '2026-12-15', campaign_name: 'A', impressions: 0, clicks: 1, spend: 1, orders: 0, sales: 0 }
    const out = slotReport([1, 4, 5, 23].map((hour) => ({ ...base, hour })), () => rules)
    expect(out.map((s) => s.clicks)).toEqual([1, 2, 1])
    expect(out[0].slot).toBe('Off 12 AM – 3 AM')
  })
})
