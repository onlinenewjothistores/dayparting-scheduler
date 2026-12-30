import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { slotBid, validate, type ScheduleRules, type Slot, type SlotAction } from '../../supabase/functions/_shared/engine.ts'
import AddCampaign from '../components/AddCampaign.tsx'
import BidBar from '../components/BidBar.tsx'
import CalendarRules from '../components/CalendarRules.tsx'
import { Notice, PageHeader, useLoad } from '../components/ui.tsx'
import { defaultRules, loadCampaigns, loadSchedules, type Schedule as Saved } from '../lib/data.ts'
import { DAY_NAMES, inr } from '../lib/format.ts'
import { scheduleRows } from '../lib/scheduleRows.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import type { RunResult } from '../../supabase/functions/_shared/runner.ts'

const STATE_TEXT = { active: 'Active', stopping: 'Stopping', stopped: 'Stopped, originals restored', ended: 'Ended, originals restored' }

export default function Schedule() {
  const [params, setParams] = useSearchParams()
  const lists = useLoad(async () => {
    const [campaigns, schedules] = await Promise.all([loadCampaigns(), loadSchedules()])
    return { campaigns, schedules }
  })
  const campaignId = params.get('campaign') ?? lists.data?.campaigns[0]?.id ?? ''
  const campaign = lists.data?.campaigns.find((c) => c.id === campaignId)
  const saved: Saved | undefined = lists.data?.schedules.find((s) => s.campaign_id === campaignId)
  const [rules, setRules] = useState<ScheduleRules>(defaultRules)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  // Other campaigns that get the same schedule. Arrives filled in from the Campaign manager.
  const [also, setAlso] = useState<string[]>(() => params.get('also')?.split(',').filter(Boolean) ?? [])
  const [keepOwn, setKeepOwn] = useState(true)

  useEffect(() => { setRules(saved ?? defaultRules()) }, [campaignId, saved?.id, lists.data])

  const set = (patch: Partial<ScheduleRules>) => setRules((r) => ({ ...r, ...patch }))
  const setSlot = (i: number, patch: Partial<Slot>) =>
    set({ slots: rules.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) })
  const problems = validate(rules)
  const others = (lists.data?.campaigns ?? []).filter((c) => c.id !== campaignId)
  const extra = others.filter((c) => also.includes(c.id))

  async function apply(body: object, done: string) {
    try {
      const r = await callFunction<RunResult>('scheduler', body)
      setMessage(r.failures
        ? { kind: 'error', text: `${done} ${r.failures} change(s) failed; see the Activity log.` }
        : { kind: 'ok', text: `${done} ${r.changes} change(s) applied in simulation.` })
    } catch (e) {
      setMessage({ kind: 'warn', text: `${done} It could not be applied right now: ${(e as Error).message}` })
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (problems.length || !campaign) return
    const replaced = extra.filter((c) => lists.data!.schedules.some((s) => s.campaign_id === c.id)).length
    if (extra.length && !confirm(`Save this schedule for ${extra.length + 1} campaigns? It runs in simulation.${replaced ? `\n\n${replaced} of the other campaigns already have a schedule, which will be replaced.` : ''}`)) return
    setBusy(true); setMessage(undefined)
    const { start_date, end_date, days, base_bid, max_bid, daily_budget, auto_off, off_time, on_time, slots, calendar = {} } = rules
    const first = {
      campaign_id: campaign.id, start_date, end_date, days, base_bid, max_bid, daily_budget,
      auto_off, off_time, on_time, slots, calendar, state: 'active',
    }
    const { error } = await supabase.from('schedules').upsert(
      extra.length ? [first, ...scheduleRows(rules, extra, lists.data!.schedules, keepOwn)] : first, { onConflict: 'campaign_id' })
    if (error) setMessage({ kind: 'error', text: error.message })
    else await apply({ action: 'run' }, extra.length ? `Schedule saved for ${extra.length + 1} campaigns.` : 'Schedule saved.')
    lists.reload(); setBusy(false)
  }

  async function stop() {
    if (!saved || !confirm('Stop this schedule and restore the original bid, budget and status?')) return
    setBusy(true); setMessage(undefined)
    await apply({ action: 'stop', scheduleId: saved.id }, 'Stop requested.')
    lists.reload(); setBusy(false)
  }

  const numberInput = (label: string, key: 'base_bid' | 'max_bid' | 'daily_budget') => (
    <label><span className="label">{label}</span>
      <input className="input" type="number" min={key === 'daily_budget' ? '0.01' : '1'} step="0.01" required value={rules[key] || ''}
        onChange={(e) => set({ [key]: Number(e.target.value) })} /></label>
  )

  return (
    <>
      <PageHeader title="Bid schedules" subtitle="Set when bids go up or down, and when a campaign turns off">
        <button className="btn" onClick={() => setAdding((a) => !a)}>{adding ? 'Cancel' : 'Add campaign'}</button>
      </PageHeader>
      {lists.error && <Notice kind="error">{lists.error}</Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      {adding && <AddCampaign onAdded={(id) => { setAdding(false); setMessage(undefined); setParams({ campaign: id }); lists.reload() }} />}

      {lists.loading ? <p className="text-sm text-slate-500">Loading…</p> : !campaign ? (
        <div className="card text-sm text-slate-600">No campaigns yet. Add one here, or upload an Excel or CSV report on the Reports page.</div>
      ) : (
        <form onSubmit={save} className="space-y-4">
          <section className="card">
            <label className="block"><span className="label">Campaign</span>
              <select className="input" value={campaignId} onChange={(e) => { setMessage(undefined); setParams({ campaign: e.target.value }) }}>
                {lists.data!.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></label>
            <p className="mt-2 text-sm text-slate-600">
              Simulated now: <strong>{campaign.status === 'enabled' ? 'On' : 'Off'}</strong>, bid <strong>{inr(campaign.bid)}</strong>, budget <strong>{inr(campaign.daily_budget)}</strong>
              {saved && <> · Schedule: <strong>{STATE_TEXT[saved.state]}</strong></>}
            </p>
            {others.length > 0 && (
              <details className="mt-3" open={extra.length > 0}>
                <summary className="cursor-pointer text-sm font-bold">Apply to more campaigns ({extra.length} ticked)</summary>
                <label className="mt-2 flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" className="size-4" checked={extra.length === others.length}
                    onChange={(e) => setAlso(e.target.checked ? others.map((c) => c.id) : [])} />Select all
                </label>
                <div className="mt-1 max-h-48 overflow-y-auto rounded border border-[#d5d9d9] p-2">
                  {others.map((c) => (
                    <label key={c.id} className="flex items-center gap-2 py-1 text-sm wrap-anywhere">
                      <input type="checkbox" className="size-4 shrink-0" checked={also.includes(c.id)}
                        onChange={(e) => setAlso(e.target.checked ? [...also, c.id] : also.filter((id) => id !== c.id))} />{c.name}
                    </label>
                  ))}
                </div>
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4" checked={keepOwn} onChange={(e) => setKeepOwn(e.target.checked)} />
                  Each ticked campaign keeps its own base bid and budget
                </label>
              </details>
            )}
          </section>

          <section className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label><span className="label">Start date</span><input className="input" type="date" required value={rules.start_date} onChange={(e) => set({ start_date: e.target.value })} /></label>
            <label><span className="label">End date</span><input className="input" type="date" required min={rules.start_date} value={rules.end_date} onChange={(e) => set({ end_date: e.target.value })} /></label>
            <fieldset className="sm:col-span-2 lg:col-span-1">
              <legend className="label">Days</legend>
              <div className="flex flex-wrap gap-1">
                {DAY_NAMES.map((d, i) => {
                  const on = rules.days.includes(i)
                  return <button key={d} type="button" aria-pressed={on} className={`btn px-1.5 py-1.5 ${on ? 'border-brand! bg-[#edfdff]! font-bold text-brand' : ''}`}
                    onClick={() => set({ days: on ? rules.days.filter((x) => x !== i) : [...rules.days, i].sort() })}>{d}</button>
                })}
              </div>
            </fieldset>
            {numberInput('Base bid (₹)', 'base_bid')}
            {numberInput('Maximum bid (₹)', 'max_bid')}
            {numberInput('Daily budget (₹)', 'daily_budget')}
          </section>

          <section className="card">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="size-4" checked={rules.auto_off} onChange={(e) => set({ auto_off: e.target.checked })} />
              Turn the campaign off and on automatically
            </label>
            <div className="mt-3 grid max-w-sm grid-cols-2 gap-3">
              <label><span className="label">Off at</span><input className="input" type="time" disabled={!rules.auto_off} value={rules.off_time} onChange={(e) => set({ off_time: e.target.value })} /></label>
              <label><span className="label">On again at</span><input className="input" type="time" disabled={!rules.auto_off} value={rules.on_time} onChange={(e) => set({ on_time: e.target.value })} /></label>
            </div>
            <p className="mt-2 text-xs text-slate-500">Off time overrides any bid slot.</p>
          </section>

          <section className="card">
            <h2 className="card-title mb-3">Bid slots</h2>
            <div className="space-y-3">
              {rules.slots.map((s, i) => (
                <div key={i} className="grid grid-cols-2 items-end gap-2 border-b border-slate-100 pb-3 sm:grid-cols-[1fr_1fr_1.3fr_0.8fr_1fr_1fr_auto]">
                  <label><span className="label">From</span><input className="input" type="time" required value={s.start} onChange={(e) => setSlot(i, { start: e.target.value })} /></label>
                  <label><span className="label">To</span><input className="input" type="time" required value={s.end} onChange={(e) => setSlot(i, { end: e.target.value })} /></label>
                  <label><span className="label">Change</span>
                    <select className="input" value={s.action} onChange={(e) => {
                      const action = e.target.value as SlotAction
                      setSlot(i, action === 'none' ? { action, percent: 0, amount: undefined }
                        : s.amount !== undefined ? { action } : { action, percent: s.percent || 10 })
                    }}>
                      <option value="increase">Increase</option><option value="decrease">Decrease</option><option value="none">No change</option>
                    </select></label>
                  <label><span className="label">% or ₹</span>
                    <select className="input" disabled={s.action === 'none'} value={s.amount === undefined ? '%' : '₹'}
                      onChange={(e) => setSlot(i, e.target.value === '₹' ? { percent: 0, amount: 1 } : { percent: 10, amount: undefined })}>
                      <option value="%">%</option><option value="₹">₹</option>
                    </select></label>
                  <label><span className="label">{s.amount === undefined ? 'Percent' : 'Rupees'}</span>
                    <input className="input" type="number" min="0" step={s.amount === undefined ? '1' : '0.01'} disabled={s.action === 'none'} value={s.amount ?? s.percent}
                      onChange={(e) => setSlot(i, s.amount === undefined ? { percent: Number(e.target.value) } : { amount: Number(e.target.value) })} /></label>
                  <div className="py-2 text-sm"><span className="text-slate-500">Bid </span><strong>{inr(slotBid(rules.base_bid, rules.max_bid, s))}</strong></div>
                  <button type="button" className="btn btn-danger" onClick={() => set({ slots: rules.slots.filter((_, j) => j !== i) })}>Remove</button>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" className="btn" onClick={() => set({ slots: [...rules.slots, { start: '12:00', end: '13:00', action: 'none', percent: 0 }] })}>Add slot</button>
              <button type="button" className="btn" onClick={() => set({ slots: defaultRules().slots, auto_off: true, off_time: '00:00', on_time: '03:00' })}>Reset to default</button>
              <p className="text-xs text-slate-500">A slot may cross midnight. Times without a slot use the base bid.</p>
            </div>
          </section>

          <CalendarRules value={rules.calendar ?? {}} onChange={(calendar) => set({ calendar })} />

          <section className="card"><h2 className="card-title mb-2">Preview for today</h2><BidBar rules={rules} /></section>

          {problems.length > 0 && <Notice kind="error"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={busy || problems.length > 0}>{busy ? 'Working…' : extra.length ? `Save schedule for ${extra.length + 1} campaigns` : saved && saved.state !== 'active' ? 'Save and restart' : 'Save schedule'}</button>
            {saved && (saved.state === 'active' || saved.state === 'stopping') &&
              <button type="button" className="btn btn-danger" disabled={busy} onClick={stop}>Stop and restore</button>}
          </div>
        </form>
      )}
    </>
  )
}
