import { DEFAULT_SLOTS, DEFAULTS, type ScheduleRules } from '../../supabase/functions/_shared/engine.ts'
import type { ReportRow } from './csv.ts'
import { addDays, today } from './format.ts'
import { fetchAll, supabase } from './supabase.ts'

export interface Campaign {
  id: string; name: string; source: 'manual' | 'sample' | 'csv'
  status: 'enabled' | 'paused'; bid: number; daily_budget: number
}
export interface Schedule extends ScheduleRules {
  id: string; campaign_id: string; state: 'active' | 'stopping' | 'stopped' | 'ended'
  auto_live?: boolean; auto_live_note?: string | null; hold?: boolean; hold_paused?: boolean
}
export type StoredRow = ReportRow & { is_sample: boolean }

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data
}

export async function loadCampaigns(): Promise<Campaign[]> {
  const rows = await fetchAll<Campaign>((a, b) => supabase.from('campaigns').select('*').order('name').range(a, b))
  return rows.map((c) => ({ ...c, bid: Number(c.bid), daily_budget: Number(c.daily_budget) }))
}

export async function loadSchedules(): Promise<Schedule[]> {
  const rows = await fetchAll<Schedule>((a, b) => supabase.from('schedules').select('*').order('id').range(a, b))
  return rows.map((s) => ({ ...s, base_bid: Number(s.base_bid), max_bid: Number(s.max_bid), daily_budget: Number(s.daily_budget) }))
}

export async function loadReport(from?: string): Promise<StoredRow[]> {
  const rows = await fetchAll<StoredRow>((a, b) => {
    let q = supabase.from('report_rows').select('date,hour,campaign_name,impressions,clicks,spend,orders,sales,is_sample')
    if (from) q = q.gte('date', from)
    return q.order('date', { ascending: false }).order('id').range(a, b)
  })
  return rows.map((r) => ({ ...r, spend: Number(r.spend), sales: Number(r.sales) }))
}

export const defaultRules = (): ScheduleRules => ({
  ...DEFAULTS, days: [...DEFAULTS.days], slots: DEFAULT_SLOTS.map((s) => ({ ...s })),
  start_date: today(), end_date: addDays(today(), 30),
})

export async function importRows(rows: ReportRow[]): Promise<void> {
  // Keep every (date, campaign) group in one batch: import replaces that group.
  const sorted = [...rows].sort((a, b) => (a.date + a.campaign_name).localeCompare(b.date + b.campaign_name))
  let batch: ReportRow[] = []
  for (let i = 0; i < sorted.length; i++) {
    batch.push(sorted[i])
    const next = sorted[i + 1]
    const boundary = !next || next.date !== sorted[i].date || next.campaign_name !== sorted[i].campaign_name
    if (boundary && (batch.length >= 1000 || !next)) {
      check(await supabase.rpc('import_report', { p_rows: batch }))
      batch = []
    }
  }
}
