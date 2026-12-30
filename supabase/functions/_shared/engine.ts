// Pure scheduling rules. Used by the Edge Function (cron) AND the React app, so
// what the dashboard shows is exactly what the scheduler does. No imports.

export type SlotAction = 'increase' | 'decrease' | 'none'
/** The change is `amount` rupees when given (percent is then 0), otherwise `percent`. */
export interface Slot { start: string; end: string; action: SlotAction; percent: number; amount?: number }
/** One date or range of dates: off all day, or running only from on_time to off_time. */
export interface DateRule { from: string; to: string; off: boolean; on_time?: string; off_time?: string }
/** Outside the chosen months and days of the month the campaign is off. A date rule wins. */
export interface Calendar { months?: number[]; day_from?: number; day_to?: number; dates?: DateRule[] }
export type CampaignStatus = 'enabled' | 'paused'

export interface ScheduleRules {
  start_date: string // YYYY-MM-DD (IST)
  end_date: string // inclusive
  days: number[] // 0 = Sunday ... 6 = Saturday
  base_bid: number
  max_bid: number
  daily_budget: number
  auto_off: boolean
  off_time: string // HH:MM
  on_time: string // HH:MM
  slots: Slot[]
  calendar?: Calendar
}

export const DEFAULT_SLOTS: Slot[] = [
  { start: '03:00', end: '09:00', action: 'increase', percent: 30 },
  { start: '09:00', end: '18:00', action: 'none', percent: 0 },
  { start: '18:00', end: '03:00', action: 'decrease', percent: 20 },
]

export const DEFAULTS = {
  base_bid: 10, max_bid: 15, daily_budget: 500,
  auto_off: true, off_time: '00:00', on_time: '03:00',
  days: [0, 1, 2, 3, 4, 5, 6],
}

/** No rule may set a bid below this many rupees. */
export const MIN_BID = 1

export const TIME_ZONE = 'Asia/Kolkata'

export interface IstNow { date: string; minutes: number; day: number }

export function istNow(at: Date = new Date()): IstNow {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(at).map((p) => [p.type, p.value]),
  )
  const date = `${parts.year}-${parts.month}-${parts.day}`
  return { date, minutes: Number(parts.hour) * 60 + Number(parts.minute), day: dayOfWeek(date) }
}

export function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** Is `minutes` inside [start, end)? end <= start means the window crosses midnight. */
export function inWindow(minutes: number, start: string, end: string): boolean {
  const s = toMinutes(start)
  const e = toMinutes(end)
  if (s === e) return false
  return s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e
}

/** The weekday a window belongs to is the day it STARTED on. */
function windowDay(now: IstNow, start: string, end: string): number {
  const afterMidnight = toMinutes(end) < toMinutes(start) && now.minutes < toMinutes(end)
  return afterMidnight ? (now.day + 6) % 7 : now.day
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** Always from the base bid (never compounds); never above the maximum. */
export function slotBid(base: number, max: number, slot: Slot | null): number {
  const sign = slot?.action === 'increase' ? 1 : slot?.action === 'decrease' ? -1 : 0
  const change = !slot || !sign ? 0 : slot.amount !== undefined ? slot.amount : (base * slot.percent) / 100
  return Math.max(MIN_BID, Math.min(round2(base + sign * change), max))
}

export interface Evaluation { bid: number; off: boolean; slot: Slot | null; daySelected: boolean }

/** Do the chosen months and days of the month include this date? */
function inCalendar(c: Calendar | undefined, date: string): boolean {
  const month = Number(date.slice(5, 7))
  const day = Number(date.slice(8, 10))
  return (c?.months?.includes(month) ?? true) && day >= (c?.day_from ?? 1) && day <= (c?.day_to ?? 31)
}

export function evaluate(r: ScheduleRules, now: IstNow): Evaluation {
  const rule = r.calendar?.dates?.find((d) => now.date >= d.from && now.date <= d.to)
  if (rule || !inCalendar(r.calendar, now.date)) {
    const slot = r.slots.find((s) => inWindow(now.minutes, s.start, s.end)) ?? null
    const off = !rule || rule.off || !inWindow(now.minutes, rule.on_time ?? '', rule.off_time ?? '')
    return { bid: slotBid(r.base_bid, r.max_bid, slot), off, slot, daySelected: true }
  }
  if (r.auto_off && inWindow(now.minutes, r.off_time, r.on_time) &&
      r.days.includes(windowDay(now, r.off_time, r.on_time))) {
    const under = r.slots.find((s) => inWindow(now.minutes, s.start, s.end)) ?? null
    return { bid: slotBid(r.base_bid, r.max_bid, under), off: true, slot: under, daySelected: true }
  }
  const slot = r.slots.find((s) => inWindow(now.minutes, s.start, s.end)) ?? null
  const day = slot ? windowDay(now, slot.start, slot.end) : now.day
  const daySelected = r.days.includes(day)
  return { bid: slotBid(r.base_bid, r.max_bid, daySelected ? slot : null), off: false, slot, daySelected }
}

export interface CampaignLive { bid: number; status: CampaignStatus; daily_budget: number }
export interface Snapshot {
  original_bid: number
  original_status: CampaignStatus
  original_budget: number
  paused_by_app: boolean
}

export interface Plan {
  bid: number
  status: CampaignStatus
  daily_budget: number
  snapshot: Snapshot | null // null = forget the snapshot (restored)
  finalState: 'stopped' | 'ended' | null
}

/** What the campaign should look like right now. Returns null when nothing applies. */
export function plan(
  r: ScheduleRules & { state: 'active' | 'stopping' | 'stopped' | 'ended' },
  live: CampaignLive,
  snapshot: Snapshot | null,
  now: IstNow,
): Plan | null {
  if (r.state === 'stopped' || r.state === 'ended') return null

  const ended = now.date > r.end_date
  if (r.state === 'stopping' || ended) {
    return {
      bid: snapshot?.original_bid ?? live.bid,
      daily_budget: snapshot?.original_budget ?? live.daily_budget,
      // Only re-enable a campaign that this app paused.
      status: snapshot?.paused_by_app ? 'enabled' : live.status,
      snapshot: null,
      finalState: r.state === 'stopping' ? 'stopped' : 'ended',
    }
  }
  if (now.date < r.start_date) {
    // Start date moved forward after changes were made: undo them until it arrives.
    if (!snapshot) return null
    return {
      bid: snapshot.original_bid, daily_budget: snapshot.original_budget,
      status: snapshot.paused_by_app ? 'enabled' : live.status,
      snapshot: null, finalState: null,
    }
  }

  const base: Snapshot = snapshot ?? {
    original_bid: live.bid, original_status: live.status,
    original_budget: live.daily_budget, paused_by_app: false,
  }
  const target = evaluate(r, now)
  let status = live.status
  let pausedByApp = base.paused_by_app
  if (target.off) {
    if (live.status === 'enabled') { status = 'paused'; pausedByApp = true }
  } else if (pausedByApp) {
    status = 'enabled'
    pausedByApp = false
  }
  // On a day that is not selected, the campaign has its own bid and budget back.
  const resting = !target.off && !target.daySelected
  return {
    bid: resting ? base.original_bid : target.bid, status, daily_budget: resting ? base.original_budget : r.daily_budget,
    snapshot: { ...base, paused_by_app: pausedByApp }, finalState: null,
  }
}

/** Returns a list of human-readable problems; empty means valid. */
export function validate(r: ScheduleRules): string[] {
  const out: string[] = []
  const time = /^([01]\d|2[0-3]):[0-5]\d$/
  if (!r.start_date || !r.end_date) out.push('Choose a start date and an end date.')
  else if (r.end_date < r.start_date) out.push('End date is before the start date.')
  if (!r.days.length) out.push('Select at least one day.')
  if (!(r.base_bid >= MIN_BID)) out.push(`Base bid must be at least ₹${MIN_BID}.`)
  if (!(r.max_bid >= r.base_bid)) out.push('Maximum bid cannot be lower than the base bid.')
  if (!(r.daily_budget > 0)) out.push('Daily budget must be more than ₹0.')
  if (r.auto_off && (!time.test(r.off_time) || !time.test(r.on_time) || r.off_time === r.on_time))
    out.push('Set different off and on times.')

  out.push(...calendarProblems(r.calendar, time))

  const used = new Array<number>(1440).fill(0)
  if (!Array.isArray(r.slots) || r.slots.length > 48) return [...out, 'Slots must be a list of up to 48 entries.']
  r.slots.forEach((s, i) => {
    const n = `Slot ${i + 1}`
    if (!s || typeof s !== 'object' || !['increase', 'decrease', 'none'].includes(s.action) || !(s.percent >= 0)) {
      out.push(`${n}: choose a change and a percentage.`)
      return
    }
    if (!time.test(s.start) || !time.test(s.end) || s.start === s.end) {
      out.push(`${n}: start and end must be two different times.`)
      return
    }
    if (s.amount !== undefined) {
      if (s.action === 'none' || s.percent !== 0 || !(s.amount > 0 && s.amount <= 100000)) out.push(`${n}: enter a rupee amount above 0.`)
    } else if (s.action !== 'none' && !(s.percent > 0)) out.push(`${n}: enter a percentage above 0.`)
    if (s.action === 'increase' && s.percent > 900) out.push(`${n}: an increase can be at most 900%.`)
    if (s.action === 'decrease' && s.percent >= 100) out.push(`${n}: a decrease must be below 100%.`)
    for (let m = 0; m < 1440; m++) if (inWindow(m, s.start, s.end)) used[m]++
  })
  if (used.some((u) => u > 1)) out.push('Time slots overlap.')
  return out
}

function calendarProblems(c: Calendar | undefined, time: RegExp): string[] {
  if (c === undefined) return []
  if (!c || typeof c !== 'object') return ['Date settings are unreadable.']
  const out: string[] = []
  const whole = (n: unknown, max: number) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= max
  if (c.months !== undefined && (!Array.isArray(c.months) || !c.months.length || !c.months.every((m) => whole(m, 12))))
    out.push('Select at least one month.')
  const [first, last] = [c.day_from ?? 1, c.day_to ?? 31]
  if (!whole(first, 31) || !whole(last, 31) || first > last) out.push('Days of the month must run from 1 to 31, first day first.')
  if (c.dates !== undefined && (!Array.isArray(c.dates) || c.dates.length > 50)) return [...out, 'Keep to 50 date rules.']
  const date = /^\d{4}-\d{2}-\d{2}$/
  ;(c.dates ?? []).forEach((d, i) => {
    const n = `Date rule ${i + 1}`
    if (!d || !date.test(d.from) || !date.test(d.to) || d.to < d.from) out.push(`${n}: choose a from date and a to date.`)
    else if (typeof d.off !== 'boolean' || (!d.off && (!time.test(d.on_time ?? '') || !time.test(d.off_time ?? '') || d.on_time === d.off_time)))
      out.push(`${n}: set two different times.`)
  })
  return out
}
