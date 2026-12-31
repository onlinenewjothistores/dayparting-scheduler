import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { LiveCampaign, LiveDetails } from '../../supabase/functions/_shared/amazonLive.ts'
import { isLargeIncrease } from '../../supabase/functions/_shared/limits.ts'
import { applyChange, CHANGES, planBids, type BidItem, type ChangeMode } from '../lib/campaignView.ts'
import { loadCampaigns, loadSchedules, type Campaign, type Schedule } from '../lib/data.ts'
import { day, inr, today } from '../lib/format.ts'
import { scheduleRows } from '../lib/scheduleRows.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import QuickSchedule from './QuickSchedule.tsx'
import { Notice, useLoad } from './ui.tsx'

/** More than this in one go is too easy to get wrong. */
const LIMIT = 25
const BID_LIMIT = 200

/** Actions for the ticked campaigns. Each live change goes through the same server checks as a single edit. */
export default function BulkBar({ selected, maxBid, onDone, onClear }: {
  selected: LiveCampaign[]; maxBid: number; onDone: () => Promise<void>; onClear: () => void
}) {
  const [bidMode, setBidMode] = useState<ChangeMode>('set')
  const [bidValue, setBidValue] = useState('')
  const [groups, setGroups] = useState(true)
  const [keywords, setKeywords] = useState(true)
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
  const navigate = useNavigate()
  const [byTime, setByTime] = useState(false)
  const inApp = selected.map((c) => appCampaigns.find((a) => a.name === c.name)).filter((a): a is Campaign => !!a)

  /** Opens the schedule form with the ticked campaigns already chosen. */
  function newSchedule() {
    const ids = selected.map((c) => appCampaigns.find((a) => a.name === c.name)?.id).filter((id) => id !== undefined)
    if (!ids.length) return setMessage({ kind: 'warn', text: 'None of these are in the app yet. Press Sync all first.' })
    const missing = selected.length - ids.length
    if (missing && !confirm(`${missing} ticked campaign(s) are not in the app yet and will be left out. Press Sync all to add them.\n\nContinue with ${ids.length}?`)) return
    navigate(`/schedule?campaign=${ids[0]}&also=${ids.slice(1).join(',')}`)
  }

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

  /** Reads each campaign, shows what would change, then sends one bid at a time. */
  async function bids() {
    const n = Number(bidValue)
    if (!(n > 0)) return setMessage({ kind: 'error', text: 'Enter an amount above 0.' })
    setBusy(true); setMessage({ kind: 'warn', text: 'Reading bids from Amazon…' })
    const work: (BidItem & { c: LiveCampaign })[] = []
    let skipped = 0
    try {
      for (const c of selected) {
        const d = await callFunction<LiveDetails>('campaigns', { action: 'details', campaignId: c.id })
        const found = planBids(d, { mode: bidMode, value: n, groups, keywords, maxBid, budget: c.budget })
        skipped += found.skipped
        work.push(...found.items.map((i) => ({ ...i, c })))
      }
    } catch (e) {
      setMessage({ kind: 'error', text: `Nothing was changed. Could not read the bids: ${(e as Error).message}` })
      return setBusy(false)
    }
    const left = skipped ? ` ${skipped} bid(s) are left as they are (under ₹1, above your maximum ${inr(maxBid)}, or above the daily budget).` : ''
    const stop = (text: string) => { setMessage({ kind: 'warn', text }); setBusy(false) }
    if (!work.length) return stop(`No bid to change.${left}`)
    if (work.length > BID_LIMIT) return stop(`That is ${work.length} bids. Select fewer campaigns: ${BID_LIMIT} bids at most in one go.`)
    const lines = work.slice(0, 15).map((w) => `${w.c.name} · ${w.label}: ${inr(w.before)} → ${inr(w.after)}`)
    if (work.length > 15) lines.push(`…and ${work.length - 15} more`)
    if (!confirm(`This changes your LIVE Amazon ads.\n\n${work.length} bid(s) in ${new Set(work.map((w) => w.c.id)).size} campaign(s):\n${lines.join('\n')}\n${left}\n\nContinue?`)) return stop('Nothing was changed.')
    const big = work.filter((w) => isLargeIncrease(w.before, w.after)).length
    if (big && !confirm(`LARGE INCREASE\n\n${big} bid(s) go up by more than 50%. Are you sure?`)) return stop('Nothing was changed.')
    let done = 0
    try {
      for (const w of work) {
        setMessage({ kind: 'warn', text: `Changing bid ${done + 1} of ${work.length}…` })
        await callFunction('campaigns', {
          action: 'change', campaignId: w.c.id, campaignName: w.c.name, kind: w.kind, id: w.id, bid: w.after,
          ...(isLargeIncrease(w.before, w.after) ? { confirmLarge: true } : {}),
        })
        done++
      }
      setMessage({ kind: 'ok', text: `${done} bid(s) changed on Amazon.${left}` })
    } catch (e) {
      setMessage({ kind: 'error', text: `${done} of ${work.length} bids changed. Stopped at "${work[done].label}": ${(e as Error).message}` })
    }
    await onDone().catch(() => {})
    setBusy(false)
  }

  /** Copy days, times, slots and dates. Each campaign keeps its own base bid and budget. */
  async function copy() {
    const source = schedules.find((s) => s.id === sourceId)
    if (!source) return
    const targets = selected.map((c) => appCampaigns.find((a) => a.name === c.name))
      .filter((a): a is Campaign => !!a && a.id !== source.campaign_id)
    const missing = selected.filter((c) => !appCampaigns.some((a) => a.name === c.name)).length
    if (!targets.length) return setMessage({ kind: 'warn', text: 'None of these are in the app yet. Press Sync all first.' })
    const { rows, replaced, skipped } = scheduleRows(source, targets, schedules, true, today())
    if (!rows.length) return setMessage({ kind: 'warn', text: `Nothing saved: these have more than one schedule on those dates: ${skipped.join(', ')}` })
    if (!confirm(`Copy this schedule to ${rows.length} campaign(s)? This only saves them; Amazon is not changed until you turn live on in Bid schedules.${replaced ? `\n\n${replaced} of them already have a schedule on these dates, which will be replaced.` : ''}`)) return
    setBusy(true); setMessage(undefined)
    const { error } = await supabase.from('schedules').upsert(rows, { defaultToNull: false })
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
        <span className="text-sm">Bid</span>
        <select className="input w-auto!" aria-label="Bid change" value={bidMode} onChange={(e) => setBidMode(e.target.value as ChangeMode)}>
          {CHANGES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <input className="input w-28!" type="number" min="0" step="0.01" aria-label="Bid amount" value={bidValue} onChange={(e) => setBidValue(e.target.value)} />
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={groups} onChange={(e) => setGroups(e.target.checked)} />Ad group bids</label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={keywords} onChange={(e) => setKeywords(e.target.checked)} />Keyword bids</label>
        <button type="button" className="btn btn-primary" disabled={busy || tooMany || !bidValue || (!groups && !keywords)} onClick={bids}>Set bids</button>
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
        <span className="text-sm">Bid schedule</span>
        <button type="button" className="btn btn-primary" aria-expanded={byTime} disabled={saved.loading || tooMany} onClick={() => setByTime((v) => !v)}>{byTime ? 'Close' : 'Set bid by time'}</button>
        <button type="button" className="font-medium text-brand hover:underline" disabled={saved.loading} onClick={newSchedule}>More options</button>
        <span className="text-sm">or</span>
        <select className="input max-w-xs" aria-label="Copy schedule from" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
          <option value="">Copy the schedule of…</option>
          {schedules.map((s) => <option key={s.id} value={s.id}>{nameOf(s)} ({day(s.start_date)} – {day(s.end_date)})</option>)}
        </select>
        <button type="button" className="btn btn-primary" disabled={busy || tooMany || !sourceId} onClick={copy}>Apply to selected</button>
      </div>
      {byTime && !tooMany && !saved.loading &&
        <QuickSchedule targets={inApp} schedules={schedules} maxBid={maxBid} missing={selected.length - inApp.length} onSaved={saved.reload} />}
      {tooMany && <Notice kind="warn">Select {LIMIT} campaigns or fewer at a time.</Notice>}
      {saved.error && <Notice kind="error">{saved.error}</Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
    </div>
  )
}
