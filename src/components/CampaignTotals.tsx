import type { ReportRow } from '../lib/csv.ts'
import { acos, count, dateTime, day, inr, pct, today } from '../lib/format.ts'
import type { Period } from '../lib/period.ts'
import { supabase } from '../lib/supabase.ts'
import { totals } from '../lib/summary.ts'
import { useLoad } from './ui.tsx'

/** All campaigns added up for the chosen days, and what today shows so far. `rows` are the chosen days, `all` is 14 days. */
export default function CampaignTotals({ rows, all, period, date, tacos }: { rows: ReportRow[]; all: ReportRow[]; period: Period; date: string; tacos: string }) {
  // When the hourly report was last asked from Amazon.
  const sync = useLoad(async () => (await supabase.from('report_sync').select('synced_at').maybeSingle()).data as { synced_at: string | null } | null, [all])
  const t = totals(rows)
  const now = totals(all.filter((r) => r.date === today()))
  const asOf = sync.data?.synced_at ? ` Updated ${dateTime(sync.data.synced_at)}.` : ''
  return (
    <>
      <p className="mb-2 text-sm text-slate-600">
        {period === 'all' ? 'Last 14 days, all campaigns.' : `${period === 'today' ? 'Today' : 'Yesterday'}, ${day(date)}, all campaigns.`}{asOf}
      </p>
      <dl className="mb-2 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-[#d5d9d9] bg-[#e7e7e7] sm:grid-cols-4 xl:grid-cols-7">
        {[['Impressions', count(t.impressions)], ['Clicks', count(t.clicks)], ['Ad spend', inr(t.spend)],
          ['Orders', count(t.orders)], ['Ad sales', inr(t.sales)], ['ACOS', pct(acos(t.spend, t.sales))], ['TACOS', tacos]].map(([label, value]) => (
          <div key={label} className={`bg-white px-4 py-3 ${label === 'TACOS' ? 'col-span-2 sm:col-span-2 xl:col-span-1' : ''}`}>
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className="text-lg font-bold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
        <strong>Today so far:</strong> ad spend <strong>{inr(now.spend)}</strong> · ad sales <strong>{inr(now.sales)}</strong> · {count(now.orders)} {now.orders === 1 ? 'order' : 'orders'}.
        {' '}Updated about once an hour; Amazon can be a few hours late.
      </p>
    </>
  )
}
