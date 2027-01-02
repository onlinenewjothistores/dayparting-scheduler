import { useEffect, useState } from 'react'
import { loadReport, type Campaign, type Schedule } from '../lib/data.ts'
import { addDays, day, inr, today } from '../lib/format.ts'
import { spentBy } from '../lib/summary.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import LivePanel, { loadLive } from './LivePanel.tsx'
import { Notice, Spinner, useLoad } from './ui.tsx'

const STYLE: Record<string, string> = {
  Running: 'bg-green-100 text-green-800', Upcoming: 'bg-[#edfdff] text-brand', Ending: 'bg-amber-100 text-amber-800',
  Stopping: 'bg-amber-100 text-amber-800', Stopped: 'bg-slate-200 text-slate-700', Ended: 'bg-slate-200 text-slate-700',
}

function labelOf(s: Schedule) {
  if (s.state !== 'active') return s.state === 'stopping' ? 'Stopping' : s.state === 'stopped' ? 'Stopped' : 'Ended'
  return s.start_date > today() ? 'Upcoming' : s.end_date < today() ? 'Ending' : 'Running'
}

/** "18:40" as "6:40 PM". */
const time = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** Every saved schedule, running ones first. */
export default function ScheduleList({ schedules, campaigns, statusOf, busy, onOpen, onDelete, onChanged, onReload }: {
  schedules: Schedule[]; campaigns: Campaign[]; statusOf: (name: string) => string; busy: boolean
  onOpen: (s: Schedule) => void; onDelete: (s: Schedule, isLive: boolean) => void; onChanged: () => void; onReload: () => void
}) {
  const live = useLoad(loadLive)
  useEffect(() => {
    window.addEventListener('live-changed', live.reload)
    return () => window.removeEventListener('live-changed', live.reload)
  }, [])
  // From the reports already in the app (Sync all, or an upload). Nothing is asked of Amazon here.
  const report = useLoad(() => loadReport(addDays(today(), -13)))
  // When the server last copied Amazon's report, once an hour.
  const sync = useLoad(async () => (await supabase.from('report_sync').select('synced_at,last_error').maybeSingle()).data as
    { synced_at: string | null; last_error: string | null } | null)
  useEffect(() => {
    const timer = setInterval(() => { report.reload(); sync.reload() }, 5 * 60_000)
    return () => clearInterval(timer)
  }, [])
  const at = sync.data?.synced_at ? new Date(sync.data.synced_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''
  const yesterday = addDays(today(), -1)
  const spent = spentBy(report.data ?? [], today(), yesterday)
  const lastDay = (report.data ?? []).filter((r) => !r.is_sample).reduce((d, r) => (r.date > d ? r.date : d), '')
  // Saved with your sign-in. ACOS above it means the ads cost more than the profit.
  const [margin, setMargin] = useState('')
  const [marginNote, setMarginNote] = useState('')
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMargin(String(data.user?.user_metadata?.margin_percent ?? ''))) }, [])
  async function saveMargin() {
    const v = Number(margin)
    if (margin && !(v >= 1 && v <= 99)) return setMarginNote('Enter a number from 1 to 99')
    const { error } = await supabase.auth.updateUser({ data: { margin_percent: margin ? v : null } })
    setMarginNote(error ? error.message : 'Saved')
  }
  const [open, setOpen] = useState('')
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const liveIds = new Set((live.data ?? []).map((t) => t.campaign_id))
  const waiting = [...new Set(schedules.filter((s) => labelOf(s) === 'Running' && !liveIds.has(s.campaign_id)).map((s) => s.campaign_id))]
  async function send(body: object, done: string) {
    setSending(true); setNote(undefined)
    try {
      const r = await callFunction<{ problems?: string[] }>('scheduler', body)
      setNote(r.problems?.length ? { kind: 'warn', text: `${done} Not live: ${r.problems.join('; ')}` } : { kind: 'ok', text: done })
    } catch (e) { setNote({ kind: 'error', text: (e as Error).message }) }
    setSending(false); onChanged()
    window.dispatchEvent(new Event('live-changed'))
  }
  function goLiveAll() {
    if (!confirm(`REAL MONEY. Turn LIVE on for ${waiting.length} campaign(s)?\n\n${waiting.slice(0, 10).map(name).join('\n')}${waiting.length > 10 ? '\n…' : ''}\n\n`
      + 'Their real bids on Amazon will change. With "off and on automatically" ticked they are also switched off and ON, even if you paused them.\n'
      + 'With many campaigns a change can take longer than 5 minutes. There are no alerts if something fails.')) return
    send({ action: 'live-on', campaignIds: waiting, acceptRisk: true }, 'Live is on.')
  }
  function stopAll() {
    if (!confirm('Stop live for ALL campaigns of this profile? Original bids are put back, and campaigns a schedule turned off are switched ON again.')) return
    send({ action: 'live-off' }, 'Stopping all live campaigns.')
  }
  /** The two ticks of a schedule that has not started. The server does the work. */
  async function tick(s: Schedule, values: { auto_live?: boolean; hold?: boolean }) {
    const who = `"${name(s.campaign_id)}"`
    if (values.hold && !confirm(`REAL MONEY. Keep ${who} paused until ${day(s.start_date)}?\n\n`
      + 'It is paused on Amazon now, and paused again if anyone switches it on. On the start date it goes live by itself and is switched on at the on time.')) return
    if (values.auto_live && !values.hold && !confirm(`REAL MONEY. Go live by itself for ${who} on ${day(s.start_date)}?\n\n`
      + 'Just after midnight its real bids on Amazon start changing, with nobody watching. With "off and on automatically" ticked it is also switched off and ON, even if you paused it.\n'
      + 'There are no alerts if something fails.')) return
    setNote(undefined); setSending(true)
    const { error } = await supabase.from('schedules').update({ ...values, auto_live_note: null }).eq('id', s.id)
    if (error) setNote({ kind: 'error', text: error.message })
    // Pauses, or switches on again, right away instead of at the next 5 minutes.
    else if (values.hold !== undefined) {
      try { await callFunction('scheduler', { action: 'run' }) }
      catch (e) { setNote({ kind: 'warn', text: `Saved. It is applied within 5 minutes: ${(e as Error).message}` }) }
      onChanged()
    }
    setSending(false); onReload()
  }
  const name = (id: string) => campaigns.find((c) => c.id === id)?.name ?? 'Campaign'
  const order = ['Running', 'Ending', 'Stopping', 'Upcoming', 'Stopped', 'Ended']
  const rows = [...schedules].sort((a, b) => order.indexOf(labelOf(a)) - order.indexOf(labelOf(b)) || a.start_date.localeCompare(b.start_date))

  return (
    <div className="space-y-4">
      {note && <Notice kind={note.kind}>{note.text}</Notice>}
      {live.error && <Notice kind="warn">Live mode is not available: {live.error}</Notice>}
      {(waiting.length > 0 || liveIds.size > 0) && (
        <section className="card flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm"><strong className="text-lg">{liveIds.size}</strong> live on Amazon · <strong className="text-lg">{waiting.length}</strong> running but not live</p>
          <div className="flex flex-wrap gap-2">
            {waiting.length > 0 && <button type="button" className="btn btn-primary" disabled={sending || !!live.error} onClick={goLiveAll}>
              {sending && <Spinner />}Go live with all running ({waiting.length})</button>}
            {liveIds.size > 0 && <button type="button" className="btn btn-danger" disabled={sending} onClick={stopAll}>Stop all live changes</button>}
          </div>
        </section>
      )}
      {rows.length > 0 && !report.loading && (
        <p className="text-xs text-slate-500">
          {report.error ? `Spend is not available: ${report.error}` : lastDay ? `Spend is from Amazon's reports, up to ${day(lastDay)}.` : 'No spend data yet.'}
          {at ? ` Updated by itself at ${at}.` : ''} The server asks Amazon every hour, and Amazon can be a few hours late.
          {sync.data?.last_error && <span className="block text-[#c40000]">The last automatic update had a problem: {sync.data.last_error}</span>}
        </p>
      )}
      {rows.length > 0 && (
        <div className="card flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-2">Your profit margin before ads
            <input className="input w-24!" inputMode="decimal" aria-label="Profit margin percent" value={margin}
              onChange={(e) => { setMargin(e.target.value); setMarginNote('') }} />%</label>
          <button type="button" className="btn" onClick={saveMargin}>Save margin</button>
          <span className="text-slate-500">{marginNote || 'Campaigns with ACOS above this are marked in red.'}</span>
        </div>
      )}
      {!rows.length ? (
        <div className="card text-sm text-slate-600">No schedules yet. Press <strong>New schedule</strong> to create one.</div>
      ) : (
        <ul className="space-y-3">
          {rows.map((s) => {
            const label = labelOf(s)
            const title = name(s.campaign_id)
            const money = spent.get(title)
            const cost = money?.sales ? Math.round((money.total / money.sales) * 100) : null
            const loss = !!money && Number(margin) > 0 && (money.sales ? (money.total / money.sales) * 100 > Number(margin) : money.total > 0)
            const status = statusOf(title)
            const isLive = liveIds.has(s.campaign_id) && (label === 'Running' || label === 'Stopping')
            return (
              <li key={s.id} className={`card border-l-4! ${isLive ? 'border-l-[#c40000]!' : label === 'Running' ? 'border-l-emerald-500!' : 'border-l-slate-300!'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className={`badge ${STYLE[label]}`}>{label}</span>
                      {isLive ? <span className="badge bg-[#c40000] text-white">LIVE</span> : <span className="badge bg-slate-100 text-slate-600">Not live</span>}
                      {status && <span className="flex items-center gap-1.5 text-xs text-slate-600">
                        <span className={`size-2 rounded-full ${status === 'Active' ? 'bg-emerald-500' : 'bg-slate-400'}`} />{status} on Amazon
                      </span>}
                    </p>
                    <p className="mt-1.5 font-bold wrap-anywhere">{title}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn" aria-label={`Edit schedule of ${title} ${s.start_date}`} onClick={() => onOpen(s)}>
                      {label === 'Running' && !isLive ? 'Edit or go live' : 'Edit'}
                    </button>
                    {isLive && <button type="button" className="btn" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? '' : s.id)}>{open === s.id ? 'Hide live bids' : 'Show live bids'}</button>}
                    {label !== 'Stopping' &&
                      <button type="button" className="btn btn-danger" disabled={busy} aria-label={`Delete schedule of ${title} ${s.start_date}`} onClick={() => onDelete(s, isLive)}>Delete</button>}
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-[#e7e7e7] pt-3 text-sm lg:grid-cols-5">
                  {[
                    ['Dates', `${day(s.start_date)} – ${day(s.end_date)}`],
                    ['Off time', s.auto_off ? `${time(s.off_time)} – ${time(s.on_time)}` : 'Never turns off'],
                    ['Bid slots', String(s.slots.length)],
                    ['Maximum bid', inr(s.max_bid)],
                  ].map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>)}
                  <div>
                    <dt className="text-xs text-slate-500">Spent and clicks, 14 days</dt>
                    <dd className="font-bold">{report.loading ? '…' : money ? `${inr(money.total)} · ${money.clicks.toLocaleString('en-IN')} clicks` : 'No data'}</dd>
                    {money && <dd className={`text-xs font-bold ${loss ? 'text-[#c40000]' : 'text-slate-600'}`}>
                      {cost === null ? 'No ad sales' : `ACOS ${cost}%`} · {money.orders} orders{loss ? ' · above your margin' : ''}</dd>}
                    {/* A report that reaches yesterday and has no row for this campaign means it spent nothing. */}
                    {money && <dd className="text-xs text-slate-500">Yesterday: {money.yesterday
                      ? `${inr(money.yesterday.spend)} · ${money.yesterday.clicks.toLocaleString('en-IN')} clicks · ${money.yesterday.orders} orders`
                      : lastDay >= yesterday ? `${inr(0)} · 0 clicks` : 'not in yet'}</dd>}
                    {money && <dd className="text-xs text-slate-500">Today: {money.today === null ? 'not in yet' : `${inr(money.today.spend)} · ${money.today.clicks.toLocaleString('en-IN')} clicks`}</dd>}
                  </div>
                </dl>
                {!isLive && (label === 'Upcoming' || s.auto_live || s.hold) && (
                  <div className="mt-3 space-y-2 border-t border-[#e7e7e7] pt-3 text-sm">
                    <label className="flex items-center gap-2 font-medium">
                      <input type="checkbox" className="size-4" checked={!!s.auto_live} disabled={sending}
                        onChange={(e) => tick(s, e.target.checked ? { auto_live: true } : { auto_live: false, ...(s.hold ? { hold: false } : {}) })} />
                      Go live by itself on {day(s.start_date)}
                    </label>
                    {s.auto_off && <label className="flex items-center gap-2 font-medium">
                      <input type="checkbox" className="size-4" checked={!!s.hold} disabled={sending}
                        onChange={(e) => tick(s, e.target.checked ? { hold: true, auto_live: true } : { hold: false })} />
                      Keep paused until the start date
                    </label>}
                    {s.auto_live_note && <p className="text-[#c40000]">Not done yet: {s.auto_live_note}. It is tried again every 5 minutes.</p>}
                  </div>
                )}
                {open === s.id && isLive && <div className="mt-3"><LivePanel campaignId={s.campaign_id} campaignName={title} running onChanged={() => { live.reload(); onChanged() }} /></div>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
