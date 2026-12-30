import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_SLOTS, DEFAULTS, evaluate, istNow, plan, slotBid, validate, type ScheduleRules } from '../supabase/functions/_shared/engine.ts'
import { applyChange } from '../src/lib/campaignView.ts'

const rules = (extra: Partial<ScheduleRules> = {}): ScheduleRules =>
  ({ ...DEFAULTS, slots: DEFAULT_SLOTS, start_date: '2026-01-01', end_date: '2027-12-31', ...extra })
const at = (iso: string) => istNow(new Date(`${iso}+05:30`))
const slot = { start: '09:00', end: '12:00', action: 'increase' as const, percent: 0, amount: 2 }

describe('rupee changes', () => {
  it('adds or takes rupees from the base bid, within ₹1 and the maximum', () => {
    expect(slotBid(10, 15, slot)).toBe(12)
    expect(slotBid(10, 15, { ...slot, amount: 20 })).toBe(15)
    expect(slotBid(10, 15, { ...slot, action: 'decrease', amount: 50 })).toBe(1)
    expect(validate(rules({ slots: [slot] }))).toEqual([])
    expect(validate(rules({ slots: [{ ...slot, percent: 5 }] })).length).toBe(1)
  })
  it('edits an amount by ₹ or %', () => {
    expect([applyChange(10, 'set', 4), applyChange(10, '+₹', 2), applyChange(10, '-₹', 2), applyChange(10, '+%', 25), applyChange(10, '-%', 25)])
      .toEqual([4, 12, 8, 12.5, 7.5])
  })
})

describe('dates and months', () => {
  const calendar = { months: [10, 11, 12], day_from: 1, day_to: 20, dates: [
    { from: '2026-12-24', to: '2026-12-24', off: false, on_time: '09:00', off_time: '23:00' },
    { from: '2026-11-10', to: '2026-11-12', off: true },
  ] }
  const r = rules({ calendar })
  it('is off outside the chosen months and days', () => {
    expect(evaluate(r, at('2026-09-05T10:00:00')).off).toBe(true)
    expect(evaluate(r, at('2026-10-25T10:00:00')).off).toBe(true)
    expect(evaluate(r, at('2026-10-05T10:00:00')).off).toBe(false)
  })
  it('lets a date rule win over months, days and weekdays', () => {
    expect(evaluate({ ...r, days: [0] }, at('2026-12-24T10:00:00'))).toMatchObject({ off: false, daySelected: true })
    expect(evaluate(r, at('2026-12-24T08:00:00')).off).toBe(true)
    expect(evaluate(r, at('2026-12-24T23:30:00')).off).toBe(true)
    expect(evaluate(r, at('2026-11-11T10:00:00')).off).toBe(true)
  })
  it('turns a campaign back on after an off date', () => {
    const paused = plan({ ...r, state: 'active' }, { bid: 10, status: 'enabled', daily_budget: 500 }, null, at('2026-11-10T10:00:00'))!
    expect(paused.status).toBe('paused')
    const back = plan({ ...r, state: 'active' }, { bid: 10, status: 'paused', daily_budget: 500 }, paused.snapshot, at('2026-11-13T10:00:00'))!
    expect(back.status).toBe('enabled')
  })
  it('refuses broken date settings', () => {
    expect(validate(rules({ calendar: { months: [] } })).length).toBe(1)
    expect(validate(rules({ calendar: { day_from: 9, day_to: 3 } })).length).toBe(1)
    expect(validate(rules({ calendar: { dates: [{ from: '2026-01-02', to: '2026-01-01', off: true }] } })).length).toBe(1)
  })
})

describe('SQL 005', () => {
  const db = new PGlite()
  beforeAll(async () => {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.schedules (slots jsonb not null default '[]', base_bid numeric not null default 10);`)
    for (const f of ['004_schedule_rules', '005_calendar_and_rupee_slots'])
      await db.exec(readFileSync(`supabase/migrations/${f}.sql`, 'utf8'))
  })
  const slots = (v: unknown) => db.query('insert into public.schedules (slots) values ($1)', [JSON.stringify(v)])
  const cal = (v: unknown) => db.query('insert into public.schedules (calendar) values ($1)', [JSON.stringify(v)])
  it('accepts good rows', async () => {
    await slots([slot]); await slots(DEFAULT_SLOTS); await cal({}); await cal(calendarOk)
  })
  const calendarOk = { months: [1, 12], day_from: 1, day_to: 10, dates: [{ from: '2026-12-24', to: '2026-12-25', off: true }] }
  it('refuses broken rupee slots and calendars', async () => {
    for (const bad of [{ ...slot, amount: 0 }, { ...slot, amount: '2' }, { ...slot, percent: 5 }, { ...slot, action: 'none' }])
      await expect(slots([bad])).rejects.toThrow(/schedules_slots_valid/)
    for (const bad of [{ months: [13] }, { months: [] }, { day_from: 0 }, { day_from: 5, day_to: 2 },
      { dates: [{ from: '2026-13-01', to: '2026-13-02', off: true }] }, { dates: [{ from: '2026-01-01', to: '2026-01-01', off: false }] }])
      await expect(cal(bad)).rejects.toThrow(/schedules_calendar_valid/)
  })
})
