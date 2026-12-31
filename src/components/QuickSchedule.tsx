import { useState } from 'react'
import { MIN_BID, slotBid, validate, type ScheduleRules, type Slot } from '../../supabase/functions/_shared/engine.ts'
import { defaultRules, type Campaign, type Schedule } from '../lib/data.ts'
import { addDays, day, inr, timeLabel, today } from '../lib/format.ts'
import { scheduleRows } from '../lib/scheduleRows.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { Notice } from './ui.tsx'

const EXAMPLE = 10
const first: Slot = { start: '18:00', end: '22:00', action: 'increase', percent: 20 }

/** "6 PM to 10 PM: bid goes up 20% (₹10.00 becomes ₹12.00)" */
function words(s: Slot): string {
  const change = s.amount !== undefined ? inr(s.amount) : `${s.percent}%`
  const what = s.action === 'none' ? 'normal bid' : `bid goes ${s.action === 'increase' ? 'up' : 'down'} ${change} (${inr(EXAMPLE)} becomes ${inr(slotBid(EXAMPLE, 100000, s))})`
  return `${timeLabel(s.start)} to ${timeLabel(s.end)}: ${what}`
}

/** A short form to set bids by time of day for the ticked campaigns. Saving does not turn live on. */
export default function QuickSchedule({ targets, schedules, maxBid, missing, onSaved }: {
  targets: Campaign[]; schedules: Schedule[]; maxBid: number; missing: number; onSaved: () => void
}) {
  const [from, setFrom] = useState(today())
  const [to, setTo] = useState(() => addDays(today(), 30))
  const [slots, setSlots] = useState<Slot[]>([first])
  const [limit, setLimit] = useState(maxBid)
  const [off, setOff] = useState(false)
  const [offAt, setOffAt] = useState('00:00')
  const [onAt, setOnAt] = useState('03:00')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()

  const rules: ScheduleRules = {
    ...defaultRules(), start_date: from, end_date: to, days: [0, 1, 2, 3, 4, 5, 6], slots, calendar: {},
    auto_off: off, off_time: offAt, on_time: onAt, base_bid: MIN_BID, max_bid: limit,
  }
  const problems = validate(rules).map((p) => p.replace(/^Slot/, 'Time'))
  const { rows, replaced, skipped } = scheduleRows(rules, targets, schedules, true, today())
  // Such a campaign's own bid is already at the limit, so "up" cannot do anything for it.
  const capped = slots.some((s) => s.action === 'increase') ? rows.filter((r) => r.base_bid >= limit).length : 0
  const set = (i: number, patch: Partial<Slot>) => setSlots(slots.map((s, j) => (j === i ? { ...s, ...patch } : s)))

  async function save() {
    const notes = [
      replaced && `${replaced} already have a schedule on these dates, which will be replaced.`,
      capped && `${capped} already bid ${inr(limit)} or more, so their bid will not go up.`,
      skipped.length && `Skipped, more than one schedule on these dates: ${skipped.join(', ')}`,
    ].filter(Boolean).join('\n')
    const summary = [...slots.map(words), ...(off ? [`Ads off from ${timeLabel(offAt)} to ${timeLabel(onAt)}`] : [])].join('\n')
    if (!confirm(`Save for ${rows.length} campaign(s), ${day(from)} to ${day(to)}?\n\n${summary}${notes ? `\n\n${notes}` : ''}\n\nThis only saves the schedules. Amazon is not changed until you turn live on in Bid schedules.`)) return
    setBusy(true); setMessage(undefined)
    const { error } = await supabase.from('schedules').upsert(rows, { defaultToNull: false })
    if (error) setMessage({ kind: 'error', text: error.message })
    else {
      const text = `Saved for ${rows.length} campaign(s).`
      try { await callFunction('scheduler', { action: 'run' }); setMessage({ kind: 'ok', text }) }
      catch (e) { setMessage({ kind: 'warn', text: `${text} It could not be applied right now: ${(e as Error).message}` }) }
      onSaved()
    }
    setBusy(false)
  }

  return (
    <div className="space-y-3 rounded-lg border border-[#d5d9d9] bg-white p-3" role="group" aria-label="Set bid by time">
      <Notice kind="warn">This only saves the schedules. To change Amazon, open Bid schedules and press Go live with all running.</Notice>

      <p className="label">1. Which dates?</p>
      <div className="grid max-w-md grid-cols-2 gap-2">
        <label><span className="label">Start date</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label><span className="label">End date</span><input className="input" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>

      <p className="label">2. At what time should the bid change?</p>
      {slots.map((s, i) => (
        <div key={i} className="border-b border-slate-100 pb-2">
          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto_auto]">
            <label><span className="label">From time</span><input className="input" type="time" value={s.start} onChange={(e) => set(i, { start: e.target.value })} /></label>
            <label><span className="label">To time</span><input className="input" type="time" value={s.end} onChange={(e) => set(i, { end: e.target.value })} /></label>
            <label><span className="label">Bid</span>
              <select className="input" value={s.action} onChange={(e) => set(i, { action: e.target.value as Slot['action'] })}>
                <option value="increase">Goes up</option><option value="decrease">Goes down</option>
              </select></label>
            <label><span className="label">By how much</span>
              <input className="input" type="number" min="0" step="0.01" value={(s.amount ?? s.percent) || ''}
                onChange={(e) => set(i, s.amount === undefined ? { percent: Number(e.target.value) } : { amount: Number(e.target.value) })} /></label>
            <label><span className="label">% or ₹</span>
              <select className="input w-auto!" value={s.amount === undefined ? '%' : '₹'}
                onChange={(e) => set(i, e.target.value === '₹' ? { percent: 0, amount: s.percent || 1 } : { percent: s.amount || 10, amount: undefined })}>
                <option value="%">%</option><option value="₹">₹</option>
              </select></label>
            <button type="button" className="btn btn-danger" disabled={slots.length === 1} onClick={() => setSlots(slots.filter((_, j) => j !== i))}>Remove</button>
          </div>
          <p className="mt-1 text-sm text-slate-600">{words(s)}</p>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => setSlots([...slots, { start: '06:00', end: '09:00', action: 'decrease', percent: 10 }])}>Add another time</button>
      <p className="text-xs text-slate-500">At all other times the normal bid is used.</p>

      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-4" checked={off} onChange={(e) => setOff(e.target.checked)} />
        Also turn the ads off for some hours
      </label>
      {off && (
        <div className="grid max-w-md grid-cols-2 gap-2">
          <label><span className="label">Ads off at</span><input className="input" type="time" value={offAt} onChange={(e) => setOffAt(e.target.value)} /></label>
          <label><span className="label">Ads on again at</span><input className="input" type="time" value={onAt} onChange={(e) => setOnAt(e.target.value)} /></label>
        </div>
      )}

      <label className="block max-w-xs"><span className="label">3. Never bid more than (₹)</span>
        <input className="input" type="number" min="1" step="0.01" value={limit || ''} onChange={(e) => setLimit(Number(e.target.value))} /></label>

      {capped > 0 && <Notice kind="warn">{capped} campaign(s) already bid {inr(limit)} or more, so their bid will not go up. Raise the limit to change that.</Notice>}
      {missing > 0 && <Notice kind="warn">{missing} ticked campaign(s) are not in the app yet. Press Sync all to add them.</Notice>}
      {problems.length > 0 && <Notice kind="error"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      <button type="button" className="btn btn-primary" disabled={busy || problems.length > 0 || !rows.length} onClick={save}>
        {busy ? 'Saving…' : `Save for ${rows.length} campaign(s)`}
      </button>
    </div>
  )
}
