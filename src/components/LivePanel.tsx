import { useState } from 'react'
import { inr } from '../lib/format.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { Notice, RefreshButton, Skeleton, Spinner, useLoad } from './ui.tsx'

export interface LiveTrial {
  campaign_id: string; wanted: boolean; paused_by_app: boolean; last_error: string | null; updated_at: string
  items: Record<string, { label: string; original: number; set: number | null }>
}

/** The live campaigns of the selected profile. The database hides other profiles' campaigns, so the join drops them. */
export async function loadLive(): Promise<LiveTrial[]> {
  const { data, error } = await supabase.from('live_trial').select('*, campaigns!inner(id)')
  if (error) throw new Error(error.message)
  return (data ?? []) as LiveTrial[]
}

/** How many campaigns are live in your other profiles. */
export async function loadLiveElsewhere(): Promise<number> {
  const [{ data, error }, mine] = await Promise.all([supabase.from('live_trial').select('campaign_id'), loadLive()])
  if (error) throw new Error(error.message)
  return Math.max(0, (data?.length ?? 0) - mine.length)
}

/** The switch that makes one campaign's schedule change real bids on Amazon. */
export default function LivePanel({ campaignId, campaignName, running, onChanged }: {
  campaignId: string; campaignName: string; running: boolean
  onChanged: () => void
}) {
  const live = useLoad(loadLive)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [changedOnly, setChangedOnly] = useState(false)
  const trial = live.data?.find((t) => t.campaign_id === campaignId)

  async function send(body: object) {
    setBusy(true); setError('')
    try { await callFunction('scheduler', body) }
    catch (e) { setError((e as Error).message) }
    live.reload(); setBusy(false); onChanged()
    window.dispatchEvent(new Event('live-changed'))
  }

  function start() {
    if (!confirm(`REAL MONEY. The schedule of "${campaignName}" will change its real bids on Amazon.\n\n`
      + 'With "off and on automatically" ticked, it also switches the campaign off and ON, even if you paused it. '
      + 'To keep it paused, stop live first.\n\n'
      + 'Your percentages are added to the bids Amazon has now. No bid goes above your maximum bid.\n'
      + 'There are no alerts if something fails, so check this page and Amazon.\n\nTurn live on?')) return
    send({ action: 'live-on', campaignIds: [campaignId], acceptRisk: true })
  }

  if (live.loading) return <Skeleton cards={1} label="Checking live status…" />
  if (live.error) return <Notice kind="warn">Live mode is not available: {live.error}</Notice>
  if (!trial) return (
    <section className="card flex flex-wrap items-center justify-between gap-3">
      {error && <div className="w-full"><Notice kind="error">{error}</Notice></div>}
      <div className="min-w-0 flex-1 basis-72">
        <h2 className="card-title flex items-center gap-2">Real Amazon bids <span className="badge bg-slate-100 text-slate-600">Off</span></h2>
        <p className="mt-1 text-sm text-slate-600">This campaign is not live: its schedule changes nothing on Amazon.</p>
        {!running && <p className="mt-1 text-xs text-slate-500">First save a schedule that runs today.</p>}
      </div>
      <button type="button" className="btn btn-danger" disabled={busy || !running} onClick={start}>
        {busy && <Spinner />}{busy ? 'Turning on…' : 'Turn live on for this campaign'}
      </button>
    </section>
  )

  const rows = Object.entries(trial.items).map(([id, i]) => ({ id, ...i, now: i.set ?? i.original }))
  const raised = rows.filter((r) => r.now > r.original).length
  const lowered = rows.filter((r) => r.now < r.original).length
  const list = changedOnly ? rows.filter((r) => r.now !== r.original) : rows
  const tiles: [string, string | number, string][] = [
    ['Bids watched', rows.length, ''], ['Raised now', raised, raised ? 'text-emerald-700' : ''],
    ['Lowered now', lowered, lowered ? 'text-amber-700' : ''], ['Turned off by schedule', trial.paused_by_app ? 'Yes' : 'No', ''],
  ]

  return (
    <section className="card overflow-hidden border-t-4! border-t-[#c40000]! p-0!">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
        <div className="min-w-0 flex-1 basis-72">
          <p className="flex items-center gap-2">
            <span className="relative flex size-2.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#c40000] opacity-60" />
              <span className="relative inline-flex size-2.5 rounded-full bg-[#c40000]" />
            </span>
            <span className="badge bg-[#c40000] text-white">{trial.wanted ? 'LIVE' : 'STOPPING'}</span>
            <span className="text-xs text-slate-500">Real Amazon bids</span>
          </p>
          <h2 className="mt-1.5 text-lg font-bold wrap-anywhere">{campaignName}</h2>
          <p className="text-xs text-slate-500">
            Last checked {new Date(trial.updated_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })} · checks every 5 minutes · do not change profile while live
          </p>
          {!trial.wanted && <p className="text-xs font-bold text-[#c40000]">Putting the original bids back.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <RefreshButton busy={live.refreshing} onClick={() => { live.reload(); onChanged() }} />
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => send({ action: 'live-off', campaignId })}>
            {busy && <Spinner />}{busy ? 'Stopping…' : 'Stop live for this campaign'}
          </button>
        </div>
      </div>
      {(error || trial.last_error) && <div className="px-4 sm:px-5"><Notice kind="error">{error || trial.last_error}</Notice></div>}
      <dl className="grid grid-cols-2 gap-px border-y border-[#e7e7e7] bg-[#e7e7e7] sm:grid-cols-4">
        {tiles.map(([label, value, tone]) => (
          <div key={label} className="bg-[#fafafa] px-4 py-3 sm:px-5">
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className={`text-xl font-bold tabular-nums ${tone}`}>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
        {([false, true] as const).map((only) => (
          <button key={String(only)} type="button" aria-pressed={changedOnly === only} onClick={() => setChangedOnly(only)}
            className={`btn py-1 text-xs ${changedOnly === only ? 'border-brand! bg-[#edfdff]! font-bold text-brand' : ''}`}>
            {only ? `Changed (${raised + lowered})` : `All bids (${rows.length})`}
          </button>
        ))}
      </div>
      <div className="relative">
        {live.refreshing && (
          <div role="status" className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-white/70 text-sm font-bold text-brand">
            <Spinner className="size-5" />Reading latest bids…
          </div>
        )}
        <div className="max-h-80 overflow-auto">
          <table className="table">
            <thead className="sticky top-0"><tr><th>Item</th><th className="text-right">Original</th><th className="text-right">Now</th><th className="text-right">Change</th></tr></thead>
            <tbody>
              {list.map((r) => {
                const percent = Math.round(((r.now - r.original) / r.original) * 100)
                return (
                  <tr key={r.id}>
                    <td className="min-w-40 whitespace-normal wrap-anywhere">{r.label}</td>
                    <td className="text-right text-slate-500">{inr(r.original)}</td>
                    <td className="text-right font-bold">{inr(r.now)}</td>
                    <td className="text-right">
                      {r.now === r.original ? <span className="text-slate-400">—</span>
                        : <span className={`badge ${percent > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{percent > 0 ? '▲ +' : '▼ '}{percent}%</span>}
                    </td>
                  </tr>
                )
              })}
              {!list.length && <tr><td colSpan={4} className="text-center text-slate-500">No bid is changed right now. All are at their original value.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
