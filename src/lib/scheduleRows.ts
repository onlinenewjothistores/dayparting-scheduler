import type { ScheduleRules } from '../../supabase/functions/_shared/engine.ts'
import type { Campaign, Schedule } from './data.ts'

const live = (s: Schedule) => s.state === 'active' || s.state === 'stopping'
export const overlaps = (a: { start_date: string; end_date: string }, b: { start_date: string; end_date: string }) =>
  a.start_date <= b.end_date && a.end_date >= b.start_date

/** The schedule to show for a campaign: running today, else the next one, else the latest. */
export function currentSchedule(schedules: Schedule[], campaignId: string, today: string): Schedule | undefined {
  const own = schedules.filter((s) => s.campaign_id === campaignId).sort((a, b) => a.start_date.localeCompare(b.start_date))
  return own.find((s) => live(s) && s.start_date <= today && s.end_date >= today) ??
    own.find((s) => live(s) && s.start_date > today) ?? own[own.length - 1]
}

/**
 * One row to save per campaign. A running or upcoming schedule on the same dates is replaced;
 * otherwise a new one is added. A campaign with two or more on those dates is skipped.
 * With keepOwn, each campaign keeps its own base bid and budget.
 */
export function scheduleRows(rules: ScheduleRules, targets: Campaign[], schedules: Schedule[], keepOwn: boolean, today: string) {
  const { start_date, end_date, days, auto_off, off_time, on_time, slots, calendar = {} } = rules
  let replaced = 0
  const skipped: string[] = []
  const rows = targets.flatMap((t) => {
    const clash = schedules.filter((s) => s.campaign_id === t.id && live(s) && overlaps(s, rules))
    if (clash.length > 1) { skipped.push(t.name); return [] }
    if (clash.length) replaced++
    // A campaign with a schedule may show a changed bid now, so its saved base values come first.
    const own = clash[0] ?? currentSchedule(schedules, t.id, today)
    const base_bid = keepOwn ? own?.base_bid ?? Math.max(1, t.bid) : rules.base_bid
    return [{
      ...(clash.length ? { id: clash[0].id } : {}),
      campaign_id: t.id, start_date, end_date, days, auto_off, off_time, on_time, slots, calendar, state: 'active' as const,
      base_bid, max_bid: Math.max(rules.max_bid, base_bid),
      daily_budget: keepOwn ? own?.daily_budget ?? t.daily_budget : rules.daily_budget,
    }]
  })
  return { rows, replaced, skipped }
}
