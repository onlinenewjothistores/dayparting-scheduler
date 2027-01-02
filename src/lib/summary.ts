import { dayOfWeek, inWindow, type ScheduleRules } from '../../supabase/functions/_shared/engine.ts'
import type { ReportRow } from './csv.ts'
import { timeLabel } from './format.ts'

export interface Totals { impressions: number; clicks: number; spend: number; orders: number; sales: number }
export const zero = (): Totals => ({ impressions: 0, clicks: 0, spend: 0, orders: 0, sales: 0 })
export function add(t: Totals, r: Totals) {
  t.impressions += r.impressions; t.clicks += r.clicks; t.spend += r.spend; t.orders += r.orders; t.sales += r.sales
}
export const totals = (rows: ReportRow[]) => rows.reduce((t, r) => (add(t, r), t), zero())

/** 7 days (0 = Sun) x 24 hours. Daily rows (no hour) are left out. */
export function heatmap(rows: ReportRow[]): Totals[][] {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, zero))
  for (const r of rows) if (r.hour != null) add(grid[dayOfWeek(r.date)][r.hour], r)
  return grid
}

export interface SlotRow extends Totals { key: string; date: string; campaign: string; slot: string; order: number }

/** Hourly rows grouped by date, campaign and that campaign's slot. */
export function slotReport(rows: ReportRow[], rulesFor: (campaign: string) => ScheduleRules): SlotRow[] {
  const out = new Map<string, SlotRow>()
  for (const r of rows) {
    if (r.hour == null) continue
    const rules = rulesFor(r.campaign_name)
    const minutes = r.hour * 60
    let slot = 'Outside slots'
    let order = 99
    if (rules.auto_off && inWindow(minutes, rules.off_time, rules.on_time)) {
      slot = `Off ${timeLabel(rules.off_time)} – ${timeLabel(rules.on_time)}`
      order = -1
    } else {
      const i = rules.slots.findIndex((s) => inWindow(minutes, s.start, s.end))
      if (i >= 0) {
        const s = rules.slots[i]
        const change = s.action === 'none' ? '0%' : `${s.action === 'increase' ? '+' : '−'}${s.amount !== undefined ? `₹${s.amount}` : `${s.percent}%`}`
        slot = `${timeLabel(s.start)} – ${timeLabel(s.end)} (${change})`
        order = i
      }
    }
    const key = `${r.date}|${r.campaign_name}|${slot}`
    const row = out.get(key) ?? { ...zero(), key, date: r.date, campaign: r.campaign_name, slot, order }
    add(row, r)
    out.set(key, row)
  }
  return [...out.values()].sort((a, b) =>
    b.date.localeCompare(a.date) || a.campaign.localeCompare(b.campaign) || a.order - b.order)
}

/** Spend and clicks of each campaign by name. Today and yesterday stay null when no row holds that day. Sample rows are left out. */
export function spentBy(rows: { campaign_name: string; date: string; spend: number; clicks: number; orders: number; sales: number; is_sample?: boolean }[], today: string, yesterday = '') {
  const out = new Map<string, { total: number; clicks: number; orders: number; sales: number; today: { spend: number; clicks: number } | null; yesterday: { spend: number; clicks: number; orders: number } | null }>()
  for (const r of rows) {
    if (r.is_sample) continue
    const s = out.get(r.campaign_name) ?? { total: 0, clicks: 0, orders: 0, sales: 0, today: null, yesterday: null }
    s.orders += r.orders
    s.sales += r.sales
    s.total += r.spend
    s.clicks += r.clicks
    if (r.date === today) s.today = { spend: (s.today?.spend ?? 0) + r.spend, clicks: (s.today?.clicks ?? 0) + r.clicks }
    if (r.date === yesterday) s.yesterday = { spend: (s.yesterday?.spend ?? 0) + r.spend, clicks: (s.yesterday?.clicks ?? 0) + r.clicks, orders: (s.yesterday?.orders ?? 0) + r.orders }
    out.set(r.campaign_name, s)
  }
  return out
}
