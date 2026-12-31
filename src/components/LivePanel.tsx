import { useState } from 'react'
import { inr } from '../lib/format.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { Notice, useLoad } from './ui.tsx'

export interface LiveTrial {
  campaign_id: string; wanted: boolean; paused_by_app: boolean; last_error: string | null; updated_at: string
  items: Record<string, { label: string; original: number; set: number | null }>
}

export async function loadLive(): Promise<LiveTrial | null> {
  const { data, error } = await supabase.from('live_trial').select('*').maybeSingle()
  if (error) throw new Error(error.message)
  return data as LiveTrial | null
}

/** The switch that makes one campaign's schedule change real bids on Amazon. */
export default function LivePanel({ campaignId, campaignName, running, nameOf, onChanged }: {
  campaignId: string; campaignName: string; running: boolean; nameOf: (id: string) => string
  onChanged: () => void
}) {
  const live = useLoad(loadLive)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const trial = live.data
  const here = trial?.campaign_id === campaignId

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
    send({ action: 'live-on', campaignId, acceptRisk: true })
  }

  if (live.loading && !trial) return null
  if (live.error) return <Notice kind="warn">Live mode is not available: {live.error}</Notice>
  return (
    <section className={`card ${trial ? 'border-[#c40000]!' : ''}`}>
      <h2 className="card-title mb-1">Real Amazon bids (live)</h2>
      {error && <Notice kind="error">{error}</Notice>}
      {!trial ? (
        <>
          <p className="text-sm text-slate-600">Off. Schedules only practise; Amazon is not changed. You can turn live on for one campaign.</p>
          <button type="button" className="btn btn-danger mt-2" disabled={busy || !running} onClick={start}>{busy ? 'Working…' : 'Turn live on for this campaign'}</button>
          {!running && <p className="mt-1 text-xs text-slate-500">First save a schedule that runs today.</p>}
        </>
      ) : (
        <>
          <p className="text-sm font-bold text-[#c40000]">
            {trial.wanted ? 'LIVE' : 'Stopping, putting original bids back'} — {here ? 'this campaign' : nameOf(trial.campaign_id)}
          </p>
          <p className="text-xs text-slate-500">Last checked {new Date(trial.updated_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}. Checked every 5 minutes.
            {trial.paused_by_app && ' The campaign is turned off by the schedule now.'} Do not change profile while live.</p>
          {trial.last_error && <Notice kind="error">{trial.last_error}</Notice>}
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {Object.entries(trial.items).map(([id, i]) => (
              <li key={id} className="flex flex-wrap justify-between gap-2 py-1 wrap-anywhere">
                <span>{i.label}</span><span>Original {inr(i.original)} · Now <strong>{inr(i.set ?? i.original)}</strong></span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => send({ action: 'live-off' })}>{busy ? 'Working…' : 'Stop all live changes'}</button>
            <button type="button" className="btn" disabled={busy} onClick={live.reload}>Refresh</button>
          </div>
        </>
      )}
    </section>
  )
}
