import { useState } from 'react'
import { Link } from 'react-router-dom'
import BidBar from '../components/BidBar.tsx'
import Icon, { type IconName } from '../components/Icon.tsx'
import CreateAd from '../components/CreateAd.tsx'
import SyncAll from '../components/SyncAll.tsx'
import Trend from '../components/Trend.tsx'
import { Notice, PageHeader, RefreshButton, useLoad } from '../components/ui.tsx'
import { loadCampaigns, loadReport, loadSchedules } from '../lib/data.ts'
import { acos, addDays, count, dateTime, inr, pct, today, day } from '../lib/format.ts'
import { supabase } from '../lib/supabase.ts'
import { add, totals, zero, type Totals } from '../lib/summary.ts'

// The "No report data" box is hidden. Set to true to show it again.
const SHOW_EMPTY_BOX: boolean = false

export default function Dashboard() {
  const [days, setDays] = useState(7)
  const [picked, setPicked] = useState('')
  // Twice the period, so each figure can be compared with the one before it.
  const report = useLoad(() => loadReport(days ? addDays(today(), -days * 2 + 1) : undefined), [days])
  const lists = useLoad(async () => {
    const [campaigns, schedules] = await Promise.all([loadCampaigns(), loadSchedules()])
    const { data } = await supabase.from('scheduler_runs').select('finished_at')
      .not('finished_at', 'is', null).order('bucket', { ascending: false }).limit(1)
    return { campaigns, schedules, lastRun: data?.[0]?.finished_at as string | undefined }
  })

  const all = report.data ?? []
  const since = days ? addDays(today(), -days + 1) : ''
  const rows = all.filter((r) => r.date >= since)
  const before = all.filter((r) => r.date < since)
  const t = totals(rows)
  const p = before.length ? totals(before) : null

  const tiles: { label: string; icon: IconName; get: (x: Totals) => number | null; show: (v: number) => string; lowerIsBetter?: boolean; neutral?: boolean }[] = [
    { label: 'Impressions', icon: 'eye', get: (x) => x.impressions, show: count },
    { label: 'Clicks', icon: 'clicks', get: (x) => x.clicks, show: count },
    { label: 'Spend', icon: 'spend', get: (x) => x.spend, show: inr, neutral: true },
    { label: 'Orders', icon: 'orders', get: (x) => x.orders, show: count },
    { label: 'Sales', icon: 'sales', get: (x) => x.sales, show: inr },
    { label: 'ACOS', icon: 'percent', get: (x) => acos(x.spend, x.sales), show: pct, lowerIsBetter: true },
  ]

  const byDate = new Map<string, Totals>()
  const byCampaign = new Map<string, Totals>()
  for (const r of rows) {
    for (const [map, key] of [[byDate, r.date], [byCampaign, r.campaign_name]] as const) {
      const x = map.get(key) ?? zero()
      add(x, r)
      map.set(key, x)
    }
  }
  const points = [...byDate].sort().map(([date, x]) => ({ date, spend: x.spend, sales: x.sales }))
  const top = [...byCampaign].sort((a, b) => b[1].spend - a[1].spend).slice(0, 5)

  const active = lists.data?.schedules.filter((s) => s.state === 'active') ?? []
  const schedule = active.find((s) => s.id === picked) ??
    active.find((s) => s.start_date <= today() && s.end_date >= today()) ?? active[0]
  const name = (id: string) => lists.data?.campaigns.find((c) => c.id === id)?.name ?? ''

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Sponsored Products performance and today's bid schedule">
        <RefreshButton busy={report.refreshing || lists.refreshing} onClick={() => { report.reload(); lists.reload() }} />
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Period">
          {[[7, '7 days'], [30, '30 days'], [0, 'All time']].map(([v, label]) => (
            <button key={v} aria-pressed={days === v} onClick={() => setDays(v as number)}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium ${days === v ? 'bg-[#edfdff] font-bold text-brand ring-1 ring-brand' : 'hover:bg-[#f2f3f3]'}`}>
              {label}
            </button>
          ))}
        </div>
      </PageHeader>
      {(report.error || lists.error) && <Notice kind="error">{report.error || lists.error}</Notice>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map((tile) => {
          const value = tile.get(t)
          const old = p && tile.get(p)
          const change = old && value != null && rows.length ? ((value - old) / old) * 100 : null
          const good = change !== null && (tile.lowerIsBetter ? change <= 0 : change >= 0)
          return (
            <div key={tile.label} className="card">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-500">{tile.label}</p>
                <span className="rounded-lg bg-blue-50 p-1.5 text-brand"><Icon name={tile.icon} className="size-4" /></span>
              </div>
              <p className="mt-2 text-xl font-semibold tracking-tight break-words xl:text-2xl">
                {report.loading ? '…' : !rows.length ? '—' : value == null ? '—' : tile.show(value)}
              </p>
              <p className={`mt-1 text-xs ${change === null || tile.neutral ? 'text-slate-400' : good ? 'text-emerald-700' : 'text-red-700'}`}>
                {change === null ? (days ? 'No earlier period' : 'All time') : `${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}% vs previous ${days} days`}
              </p>
            </div>
          )
        })}
      </div>

      {SHOW_EMPTY_BOX && !report.loading && !rows.length && (
        <div className="card mt-4 flex flex-col items-center gap-2 py-10! text-center">
          <span className="rounded-full bg-blue-50 p-3 text-brand"><Icon name="reports" /></span>
          <p className="font-semibold">No report data for this period</p>
          <p className="text-sm text-slate-500">Upload your Sponsored Products Excel or CSV report to see results here.</p>
          <Link className="btn btn-primary mt-2" to="/reports">Upload a report</Link>
        </div>
      )}

      {points.length > 1 && (
        <section className="card mt-4"><h2 className="card-title mb-3">Sales and spend by day</h2><Trend points={points} /></section>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-5 [&>*]:min-w-0">
        <section className={`card ${top.length ? 'xl:col-span-3' : 'xl:col-span-5'}`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="card-title">24-hour bid schedule (today)</h2>
            {active.length > 1 && (
              <select className="input w-auto max-w-full" value={schedule?.id} onChange={(e) => setPicked(e.target.value)} aria-label="Campaign">
                {active.map((s) => <option key={s.id} value={s.id}>{name(s.campaign_id)}{active.some((x) => x.id !== s.id && x.campaign_id === s.campaign_id) ? ` (from ${day(s.start_date)})` : ''}</option>)}
              </select>
            )}
          </div>
          {schedule ? (
            <>
              <p className="mb-2 text-sm font-medium">{name(schedule.campaign_id)}</p>
              {(today() < schedule.start_date || today() > schedule.end_date) &&
                <Notice kind="warn">Today is outside this schedule's dates, so the plan below is not being applied.</Notice>}
              <BidBar rules={schedule} />
            </>
          ) : (
            <p className="text-sm text-slate-600">No active bid schedule. <Link className="font-medium text-brand hover:underline" to="/schedule">Create schedule</Link>.</p>
          )}
          <p className="mt-3 text-xs text-slate-500">
            Last automatic run: {lists.data?.lastRun ? dateTime(lists.data.lastRun) : 'none yet (the timer is not set up)'}
          </p>
        </section>
        {top.length > 0 && (
          <section className="card xl:col-span-2">
            <h2 className="card-title mb-2">Top campaigns by spend</h2>
            <div className="overflow-x-auto">
              <table className="table">
                <thead><tr><th>Campaign</th><th>Spend</th><th>ACOS</th></tr></thead>
                <tbody>{top.map(([n, x]) => (
                  <tr key={n}><td className="max-w-40 truncate" title={n}>{n}</td><td>{inr(x.spend)}</td><td>{pct(acos(x.spend, x.sales))}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      <div className="mt-4">
        <SyncAll onData={() => { report.reload(); lists.reload() }} />
        <CreateAd onCreated={lists.reload} />
      </div>
    </>
  )
}
