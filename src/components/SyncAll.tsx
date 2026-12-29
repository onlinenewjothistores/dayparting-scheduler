import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { Grain, PerfRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { importRows } from '../lib/data.ts'
import { loadProfiles } from '../lib/profiles.ts'
import { callFunction } from '../lib/supabase.ts'
import { Notice } from './ui.tsx'

// Kept outside the component so a sync carries on when you open another page.
interface Status { busy: boolean; done: number; kind?: 'ok' | 'error'; text: string }
let status: Status = { busy: false, done: 0, text: '' }
const listeners = new Set<() => void>()
const set = (next: Partial<Status>) => { status = { ...status, ...next }; listeners.forEach((l) => l()) }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export const useSyncBusy = () => useSyncExternalStore(subscribe, () => status.busy)

async function report(grain: Grain, label: string, profile: string): Promise<number> {
  set({ text: `Asking Amazon for ${label}…` })
  const { reportId } = await callFunction<{ reportId: string }>('campaigns', { action: 'report-start', grain })
  const started = Date.now()
  let failures = 0
  while (Date.now() - started < 30 * 60_000) {
    await new Promise((r) => setTimeout(r, 15_000))
    set({ text: `Amazon is preparing ${label} (${Math.round((Date.now() - started) / 1000)}s). Keep this site open.` })
    let r: { status: string; reason?: string; rows?: PerfRow[] }
    try {
      r = await callFunction('campaigns', { action: 'report-status', grain, reportId })
      failures = 0
    } catch (e) {
      if (++failures >= 4) throw e
      continue
    }
    if (r.status === 'FAILED') throw new Error(`Amazon could not prepare ${label}: ${r.reason ?? 'no reason given'}`)
    if (r.status === 'COMPLETED') {
      set({ text: `Saving ${label}…` })
      // Rows are filed under the profile in use, which another tab could have changed.
      if ((await loadProfiles()).current !== profile) throw new Error('The profile was switched during the sync. Run Sync all again.')
      if (r.rows?.length) await importRows(r.rows)
      return r.rows?.length ?? 0
    }
  }
  throw new Error(`Amazon took too long to prepare ${label}. Try again later.`)
}

async function syncAll() {
  if (status.busy) return
  set({ busy: true, kind: undefined, text: 'Reading campaigns…' })
  let campaigns = ''
  try {
    const { current } = await loadProfiles()
    const c = await callFunction<{ total: number }>('campaigns', { action: 'sync' })
    campaigns = `${c.total} campaigns copied. `
    set({ done: status.done + 1 })
    const hourly = await report('hourly', 'the last 14 days by hour', current)
    set({ done: status.done + 1 })
    const daily = await report('daily', 'the 46 days before that', current)
    set({ done: status.done + 1, kind: 'ok', text: `Synced. ${campaigns}${hourly + daily} performance rows saved.` })
  } catch (e) {
    set({ kind: 'error', text: `${campaigns}${(e as Error).message}` })
  }
  set({ busy: false })
}

/** One button that fills every page from Amazon. It only reads from Amazon. */
export default function SyncAll({ onData }: { onData: () => void }) {
  const s = useSyncExternalStore(subscribe, () => status)
  const seen = useRef(s.done)
  useEffect(() => {
    if (seen.current === s.done) return
    seen.current = s.done
    onData()
  }, [s.done, onData])
  return (
    <div className="card mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="card-title">Sync all from Amazon</h2>
          <p className="text-sm text-slate-600">Brings campaigns and 60 days of clicks, spend, orders and sales into every page. Your ads are not changed.</p>
        </div>
        <button type="button" className="btn btn-primary" disabled={s.busy} onClick={syncAll}>{s.busy ? 'Syncing…' : 'Sync all'}</button>
      </div>
      {s.text && (s.busy
        ? <p className="mt-3 text-sm text-slate-600" role="status">{s.text}</p>
        : <div className="mt-3"><Notice kind={s.kind ?? 'ok'}>{s.text}</Notice></div>)}
    </div>
  )
}
