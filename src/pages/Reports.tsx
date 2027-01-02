import { useState, type ChangeEvent } from 'react'
import { Notice, PageHeader, RefreshButton, useLoad } from '../components/ui.tsx'
import { hourlyClashes, parseReport, parseSheets, TEMPLATE_CSV } from '../lib/csv.ts'
import { defaultRules, importRows, loadCampaigns, loadReport, loadSchedules } from '../lib/data.ts'
import { currentSchedule } from '../lib/scheduleRows.ts'
import { acos, addDays, count, DAY_NAMES, day, hourLabel, inr, pct, today } from '../lib/format.ts'
import { heatmap, slotReport, type Totals } from '../lib/summary.ts'

// One-hue sequential ramp, light to dark.
const RAMP = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95', '#0d366b']
const METRICS = {
  spend: { label: 'Spend', get: (t: Totals) => t.spend, show: inr },
  impressions: { label: 'Impressions', get: (t: Totals) => t.impressions, show: count },
  clicks: { label: 'Clicks', get: (t: Totals) => t.clicks, show: count },
  orders: { label: 'Orders', get: (t: Totals) => t.orders, show: count },
  sales: { label: 'Sales', get: (t: Totals) => t.sales, show: inr },
  acos: { label: 'ACOS', get: (t: Totals) => acos(t.spend, t.sales) ?? 0, show: (v: number) => (v ? pct(v) : 'no sales') },
}
const PAGE = 50

export default function Reports() {
  const [from, setFrom] = useState(addDays(today(), -30))
  const [to, setTo] = useState(today())
  const [campaign, setCampaign] = useState('')
  const [metric, setMetric] = useState<keyof typeof METRICS>('spend')
  const [page, setPage] = useState(0)
  const [cell, setCell] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const state = useLoad(async () => {
    const [rows, campaigns, schedules] = await Promise.all([loadReport(from), loadCampaigns(), loadSchedules()])
    return { rows, campaigns, schedules }
  }, [from])

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target
    const file = input.files?.[0]
    if (!file) return
    setBusy(true); setMessage(undefined)
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('File is larger than 10 MB. Split it into shorter date ranges.')
      if (/\.xls$/i.test(file.name)) throw new Error('This is an old .xls file. In Excel, use Save As and choose .xlsx.')
      // The Excel reader is only downloaded when an Excel file is chosen.
      const { rows, errors, skipped } = /\.xlsx$/i.test(file.name)
        ? parseSheets(await (await import('read-excel-file/browser')).default(file))
        : parseReport(await file.text())
      if (!rows.length) throw new Error(errors[0] ?? 'No data rows found.')
      // Ask before daily totals replace hour-by-hour data already saved.
      const daysWithoutHour = rows.filter((r) => r.hour == null).map((r) => r.date).sort()
      if (daysWithoutHour.length) {
        const clashes = hourlyClashes(rows, (await loadReport(daysWithoutHour[0])).filter((r) => r.hour != null))
        if (clashes && !confirm(`This file has no hour for ${clashes} campaign day(s) that already have hourly data.\n\nImporting will REPLACE the hourly data, and the heatmap will lose those days.\n\nReplace it?`)) {
          setMessage({ kind: 'warn', text: 'Nothing was imported. Your hourly data is unchanged.' })
          input.value = ''
          setBusy(false)
          return
        }
      }
      await importRows(rows)
      const dates = rows.map((r) => r.date).sort()
      setFrom(dates[0] < from ? dates[0] : from)
      if (dates[dates.length - 1] > to) setTo(dates[dates.length - 1])
      const daily = rows.filter((r) => r.hour == null).length
      const notes = [
        `Imported ${count(rows.length)} rows.`,
        skipped ? `Skipped ${skipped}: ${errors.join(' ')}` : '',
        daily ? `${count(daily)} rows have no hour, so they are not in the heatmap or slot report.` : '',
      ]
      setMessage({ kind: skipped || daily ? 'warn' : 'ok', text: notes.filter(Boolean).join(' ') })
      state.reload()
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message })
    }
    input.value = ''
    setBusy(false)
  }

  const rows = (state.data?.rows ?? []).filter((r) => r.date <= to && (!campaign || r.campaign_name === campaign))
  const names = [...new Set((state.data?.rows ?? []).map((r) => r.campaign_name))].sort()
  const m = METRICS[metric]
  const grid = heatmap(rows)
  const max = Math.max(0, ...grid.flat().map(m.get))
  const byName = new Map((state.data?.campaigns ?? []).map((c) => [c.name, currentSchedule(state.data!.schedules, c.id, today())]))
  const slots = slotReport(rows, (name) => byName.get(name) ?? defaultRules())
  const pages = Math.max(1, Math.ceil(slots.length / PAGE))
  const current = Math.min(page, pages - 1)

  return (
    <>
      <PageHeader title="Reports" subtitle="Upload your Excel or CSV report and find your best hours">
        <RefreshButton busy={state.refreshing} onClick={state.reload} />
        <a className="btn" download="dayparting-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE_CSV)}`}>CSV template</a>
        <label className={`btn btn-primary ${busy ? 'opacity-50' : ''}`}>{busy ? 'Importing…' : 'Upload Excel or CSV'}
          <input type="file" accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" disabled={busy} onChange={upload} />
        </label>
      </PageHeader>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      {state.error && <Notice kind="error">{state.error}</Notice>}

      <div className="card mb-4 grid gap-3 sm:grid-cols-4">
        <label><span className="label">From</span><input className="input" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label><span className="label">To</span><input className="input" type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <label><span className="label">Campaign</span>
          <select className="input" value={campaign} onChange={(e) => setCampaign(e.target.value)}>
            <option value="">All campaigns</option>{names.map((n) => <option key={n}>{n}</option>)}
          </select></label>
        <label><span className="label">Heatmap shows</span>
          <select className="input" value={metric} onChange={(e) => setMetric(e.target.value as keyof typeof METRICS)}>
            {Object.entries(METRICS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select></label>
      </div>

      <section className="card mb-4">
        <h2 className="card-title">{m.label} by day and hour (IST)</h2>
        <p className="mb-2 min-h-5 text-sm text-slate-600" aria-live="polite">{cell || 'Point at or tap a square to see its value.'}</p>
        {max === 0 ? <p className="text-sm text-slate-500">{state.loading ? 'Loading…' : 'No hourly data for this selection.'}</p> : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0.5 text-xs text-slate-500">
                <thead><tr><th className="w-9" />{Array.from({ length: 24 }, (_, h) => <th key={h} className="font-normal">{h % 3 === 0 ? hourLabel(h).replace(' ', '') : ''}</th>)}</tr></thead>
                <tbody>
                  {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                    <tr key={d}>
                      <th className="pr-1 text-left font-normal">{DAY_NAMES[d]}</th>
                      {grid[d].map((t, h) => {
                        const v = m.get(t)
                        const text = `${DAY_NAMES[d]} ${hourLabel(h)}: ${m.label} ${m.show(v)}`
                        return <td key={h} title={text} aria-label={text} className="h-6 rounded-sm"
                          style={{ background: v ? RAMP[Math.min(RAMP.length - 1, Math.floor((v / max) * RAMP.length))] : '#f1f5f9' }}
                          onMouseEnter={() => setCell(text)} onClick={() => setCell(text)} />
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex items-center gap-1 text-xs text-slate-500">
              <span>Low</span>{RAMP.map((c) => <span key={c} className="size-3 rounded-sm" style={{ background: c }} />)}<span>High ({m.show(max)})</span>
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h2 className="card-title mb-2">Slot report</h2>
        <div className="max-h-[28rem] overflow-auto">
          <table className="table">
            <thead className="sticky top-0"><tr><th>Date</th><th>Campaign</th><th>Slot</th><th>Impressions</th><th>Clicks</th><th>Spend</th><th>Orders</th><th>Sales</th><th>ACOS</th></tr></thead>
            <tbody>
              {slots.slice(current * PAGE, (current + 1) * PAGE).map((s) => (
                <tr key={s.key}><td>{day(s.date)}</td><td>{s.campaign}</td><td>{s.slot}</td><td>{count(s.impressions)}</td><td>{count(s.clicks)}</td>
                  <td>{inr(s.spend)}</td><td>{count(s.orders)}</td><td>{inr(s.sales)}</td><td>{pct(acos(s.spend, s.sales))}</td></tr>
              ))}
              {!slots.length && <tr><td colSpan={9} className="text-slate-500">No hourly data.</td></tr>}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <button className="btn" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
            <span>Page {current + 1} of {pages}</span>
            <button className="btn" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</button>
          </div>
        )}
      </section>
    </>
  )
}
