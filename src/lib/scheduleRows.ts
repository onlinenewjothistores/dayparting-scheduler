import type { ScheduleRules } from '../../supabase/functions/_shared/engine.ts'
import type { Campaign, Schedule } from './data.ts'

/** One schedule row per campaign. With keepOwn, each one keeps its own base bid and budget. */
export function scheduleRows(rules: ScheduleRules, targets: Campaign[], schedules: Schedule[], keepOwn: boolean) {
  const { start_date, end_date, days, auto_off, off_time, on_time, slots, calendar = {} } = rules
  return targets.map((t) => {
    // A campaign with a schedule may show a changed bid now, so its saved base values come first.
    const own = schedules.find((s) => s.campaign_id === t.id)
    const base_bid = keepOwn ? own?.base_bid ?? Math.max(1, t.bid) : rules.base_bid
    return {
      campaign_id: t.id, start_date, end_date, days, auto_off, off_time, on_time, slots, calendar, state: 'active' as const,
      base_bid, max_bid: Math.max(rules.max_bid, base_bid),
      daily_budget: keepOwn ? own?.daily_budget ?? t.daily_budget : rules.daily_budget,
    }
  })
}
