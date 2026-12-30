import { useState } from 'react'
import type { LiveCampaign } from '../../supabase/functions/_shared/amazonLive.ts'
import { isLargeIncrease } from '../../supabase/functions/_shared/limits.ts'
import { applyChange, CHANGES, type ChangeMode } from '../lib/campaignView.ts'
import { loadCampaigns, loadSchedules, type Campaign, type Schedule } from '../lib/data.ts'
import { inr } from '../lib/format.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { Notice, useLoad } from './ui.tsx'

/** More than this in one go is too easy to get wrong. */
const LIMIT = 25

/** Actions for the ticked campaigns. Each live change goes through the same server checks as a single edit. */
export default function BulkBar({ selected, onDone, onClear }: { selected: LiveCampaign[]; onDone: () => Promise<void>; onClear: () => void }) {
  const [mode, setMode] = useState<ChangeMode>('+%')
  const [value, setValue] = useState('')
  const [sourceId, setSourceId] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const saved = useLoad(async () => {
    const [campaigns, schedules] = await Promise.all([loadCampaigns(), loadSchedules()])
    return { campaigns, schedules }
  })
  const appCampaigns: Campaign[] = saved.data?.campaigns ?? []
  const schedules: Schedule[] = saved.data?.schedules ?? []
  const tooMany = selected.length > LIMIT

  /** One Amazon change after another; stops at the first refusal. */
  async function live(title: string, changes: { c: LiveCampaign; body: object; line: string }[]) {
    if (!changes.length) return setMessage({ kind: 'warn', text: 'Nothing to change for the selected campaigns.' })
    if (!confirm(`This changes your LIVE Amazon ads.\n\n${title} for ${changes.length} campaign(s):\n${changes.map((x) => x.line).join('\n')}\n\nContinue?`)) return
    setBusy(true); setMessage(undefined)
    let done = 0
    try {
      for (const { c, body } of changes) {
        await callFunction('campaigns', { action: 'change', campaignId: c.id, campaignName: c.name, kind: 'campaign', id: c.id, ...body })
        done++
      }
      setMessage({ kind: 'ok', text: `${done} campaign(s) changed on Amazon.` })
    } catch (e) {
      setMessage({ kind: 'error', text: `${done} of ${changes.length} changed. Stopped at "${changes[done].c.name}": ${(e as Error).message}` })
    }
    await onDone().catch(() => {})
    setBusy(false)
  }

  const turn = (state: 'ENABLED' | 'PAUSED') => live(state === 'ENABLED' ? 'Turn on' : 'Turn off',
    selected.filter((c) => c.state !== state).map((c) => ({ c, body: { state }, line: c.name })))

  function budget() {
    const n = Number(value)
    if (!(n > 0)) return setMessage({ kind: 'error', text: 'Enter an amount above 0.' })
    const changes = selected.filter((c) => c.budget !== null).map((c) => ({ c, next: applyChange(c.budget!, mode, n) }))
    if (changes.some((x) => !(x.next > 0))) return setMessage({ kind: 'error', text: 'That would take a budget to ₹0 or less.' })
    const big = changes.filter((x) => isLargeIncrease(x.c.budget!, x.next)).length
    if (big && !confirm(`LARGE INCREASE\n\n${big} budget(s) go up by more than 50%. Are you sure?`)) return
    live('Change daily budget', changes.filter((x) => x.next !== x.c.budget)
      .map(({ c, next }) => ({ c, body: { budget: next }, line: `${c.name}: ${inr(c.budget)} → ${inr(next)}` })))
  }

  /** Copy days, times, slots and dates. Each campaign keeps its own base bid and budget. */
  async function copy() {
    const source = schedules.find((s) => s.campaign_id === sourceId)
    if (!source) return
    const targets = selected.map((c) => appCampaigns.find((a) => a.name === c.name))
      .filter((a): a is Campaign => !!a && a.id !== sourceId)
    const missing = selected.filter((c) => !appCampaigns.some((a) => a.name === c.name)).length
    if (!targets.length) return setMessage({ kind: 'warn', text: 'None of these are in the app yet. Press Sync all first.' })
    const replaced = targets.filter((t) => schedules.some((s) => s.campaign_id === t.id)).length
    if (!confirm(`Copy this schedule to ${targets.length} campaign(s)? It runs in simulation.${replaced ? `\n\n${replaced} of them already have a schedule, which will be replaced.` : ''}`)) return
    setBusy(true); setMessage(undefined)
    const { start_date, end_date, days, max_bid, auto_off, off_time, on_time, slots, calendar = {} } = source
    const rows = targets.map((t) => {
      // A campaign with a schedule may show a changed bid now, so keep its saved base values.
      const own = schedules.find((s) => s.campaign_id === t.id)
      const base_bid = own?.base_bid ?? Math.max(1, t.bid)
      return {
        campaign_id: t.id, start_date, end_date, days, auto_off, off_time, on_time, slots, calendar, state: 'active',
        base_bid, max_bid: Math.max(max_bid, base_bid), daily_budget: own?.daily_budget ?? t.daily_budget,
      }
    })
    const { error } = await supabase.from('schedules').upsert(rows, { onConflict: 'campaign_id' })
    if (error) setMessage({ kind: 'error', text: error.message })
    else {
      const text = `Schedule copied to ${rows.length} campaign(s).${missing ? ` ${missing} not in the app were skipped.` : ''}`
      try { await callFunction('scheduler', { action: 'run' }); setMessage({ kind: 'ok', text }) }
      catch (e) { setMessage({ kind: 'warn', text: `${text} It could not be applied right now: ${(e as Error).message}` }) }
      saved.reload()
    }
    setBusy(false)
  }

  const nameOf = (s: Schedule) => appCampaigns.find((c) => c.id === s.campaign_id)?.name ?? 'Unknown'

  return (
    <div className="mb-3 space-y-2 rounded-lg border border-brand bg-[#edfdff] p-3" role="region" aria-label="Selected campaigns">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-sm">{selected.length} selected</strong>
        <button type="button" className="btn" disabled={busy || tooMany} onClick={() => turn('ENABLED')}>Turn on</button>
        <button type="button" className="btn" disabled={busy || tooMany} onClick={() => turn('PAUSED')}>Turn off</button>
        <button type="button" className="font-medium text-brand hover:underline" onClick={onClear}>Clear</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Daily budget</span>
        <select className="input w-auto!" aria-label="Budget change" value={mode} onChange={(e) => setMode(e.target.value as ChangeMode)}>
          {CHANGES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <input className="input w-28!" type="number" min="0" step="0.01" aria-label="Budget amount" value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="button" className="btn btn-primary" disabled={busy || tooMany || !value} onClick={budget}>Change budgets</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Bid schedule (simulation)</span>
        <select className="input max-w-xs" aria-label="Copy schedule from" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
          <option value="">Copy the schedule of…</option>
          {schedules.map((s) => <option key={s.id} value={s.campaign_id}>{nameOf(s)}</option>)}
        </select>
        <button type="button" className="btn btn-primary" disabled={busy || tooMany || !sourceId} onClick={copy}>Apply to selected</button>
      </div>
      {tooMany && <Notice kind="warn">Select {LIMIT} campaigns or fewer at a time.</Notice>}
      {saved.error && <Notice kind="error">{saved.error}</Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
    </div>
  )
}
