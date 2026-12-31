// Filtering, per-campaign totals and export for the campaign table. No network here.
import type { LiveCampaign, LiveDetails } from '../../supabase/functions/_shared/amazonLive.ts'
import { TIME_ZONE } from '../../supabase/functions/_shared/engine.ts'
import type { ReportRow } from './csv.ts'
import { add, zero, type Totals } from './summary.ts'

export type Quick = '' | 'noOrders' | 'outOfBudget' | 'topBoost'
export const QUICK: [Exclude<Quick, ''>, string][] = [
  ['noOrders', 'Campaigns with spend and no orders'],
  ['outOfBudget', 'Out of budget campaigns'],
  ['topBoost', 'Campaigns with a top-of-search boost'],
]

export const CHANGES = [['set', 'Set to ₹'], ['+₹', '+ ₹'], ['-₹', '− ₹'], ['+%', '+ %'], ['-%', '− %']] as const
export type ChangeMode = (typeof CHANGES)[number][0]

/** The new amount in rupees. */
export function applyChange(current: number, mode: ChangeMode, value: number): number {
  const next = mode === 'set' ? value : mode === '+₹' ? current + value : mode === '-₹' ? current - value
    : current * (1 + (mode === '+%' ? value : -value) / 100)
  return Math.round((next + Number.EPSILON) * 100) / 100
}

export interface BidItem { kind: 'adGroup' | 'target'; id: string; label: string; before: number; after: number }

/** Which bids inside one campaign would change. Bids over a limit are left alone and counted. */
export function planBids(d: LiveDetails, o: { mode: ChangeMode; value: number; groups: boolean; keywords: boolean; maxBid: number; budget: number | null }) {
  const found = [
    ...(o.groups ? d.adGroups.map((g) => ({ kind: 'adGroup' as const, id: g.id, label: `Ad group ${g.name}`, state: g.state, bid: g.bid })) : []),
    ...(o.keywords ? d.targets.filter((t) => !t.negative).map((t) => ({ kind: 'target' as const, id: t.id, label: t.label, state: t.state, bid: t.bid })) : []),
  ]
  const items: BidItem[] = []
  let skipped = 0
  for (const x of found) {
    // No own bid means it follows the ad group's default.
    if (x.state === 'ARCHIVED' || x.bid === null) continue
    const after = applyChange(x.bid, o.mode, o.value)
    if (after === x.bid) continue
    // Under ₹1, over your maximum (when going up), or over the daily budget.
    if (after < 1 || (after > o.maxBid && after > x.bid) || (o.budget !== null && after > o.budget)) skipped++
    else items.push({ kind: x.kind, id: x.id, label: x.label, before: x.bid, after })
  }
  return { items, skipped }
}

/** Date range choices, newest day included. */
export const RANGES = ['Today', 'Yesterday', 'Last 7 days', 'Last 14 days', 'Last 30 days', 'Last 60 days', 'This month', 'Last month', 'Custom'] as const
export type Range = (typeof RANGES)[number]

export function rangeDates(range: Exclude<Range, 'Custom'>, today: string): [string, string] {
  const back = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)
  const monthStart = `${today.slice(0, 7)}-01`
  if (range === 'Today') return [today, today]
  if (range === 'Yesterday') return [back(today, 1), back(today, 1)]
  if (range === 'This month') return [monthStart, today]
  if (range === 'Last month') return [`${back(monthStart, 1).slice(0, 7)}-01`, back(monthStart, 1)]
  return [back(today, Number(range.split(' ')[1]) - 1), today]
}

/** Ready-made column sets: the keys each view shows. */
export const VIEWS: Record<string, string[]> = {
  Default: ['type', 'start', 'end', 'bidding', 'clicks', 'orders', 'spend', 'sales', 'cpc', 'acos'],
  Performance: ['clicks', 'orders', 'spend', 'sales', 'cpc', 'acos'],
  Settings: ['type', 'start', 'end', 'bidding'],
}

export function byName(rows: ReportRow[]): Map<string, Totals> {
  const out = new Map<string, Totals>()
  for (const r of rows) {
    const t = out.get(r.campaign_name) ?? zero()
    add(t, r)
    out.set(r.campaign_name, t)
  }
  return out
}

export const outOfBudget = (c: Pick<LiveCampaign, 'delivery' | 'reasons'>) =>
  [c.delivery, ...c.reasons].some((s) => /OUT_OF_BUDGET|BUDGET_EXCEEDED/.test(s))

export function filterCampaigns(list: LiveCampaign[], stats: Map<string, Totals>,
  f: { search: string; state: '' | 'ENABLED' | 'PAUSED'; quick: Quick }): LiveCampaign[] {
  const search = f.search.trim().toLowerCase()
  return list.filter((c) => {
    const t = stats.get(c.name)
    return (c.name.toLowerCase().includes(search) || c.id.toLowerCase().includes(search)) && (!f.state || c.state === f.state) &&
      (f.quick !== 'noOrders' || (!!t && t.spend > 0 && t.orders === 0)) &&
      (f.quick !== 'outOfBudget' || outOfBudget(c)) &&
      (f.quick !== 'topBoost' || c.topOfSearch > 0)
  })
}

/** Amazon's date-time as a date in India; empty when there is none. */
export function campaignDate(v: string): string {
  const t = new Date(v)
  return v && !Number.isNaN(t.getTime())
    ? t.toLocaleDateString('en-IN', { timeZone: TIME_ZONE, day: '2-digit', month: 'short', year: 'numeric' }) : ''
}

/** CSV text. A leading = + - @ is quoted so a spreadsheet does not run it as a formula. */
export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map((v) => {
    const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v)
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',')).join('\r\n')
}
