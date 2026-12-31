import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { slotBid, validate, type ScheduleRules, type Slot, type SlotAction } from '../../supabase/functions/_shared/engine.ts'
import AddCampaign from '../components/AddCampaign.tsx'
import BidBar from '../components/BidBar.tsx'
import CalendarRules from '../components/CalendarRules.tsx'
import LivePanel, { loadLive } from '../components/LivePanel.tsx'
import ScheduleList from '../components/ScheduleList.tsx'
import { Notice, PageHeader, RefreshButton, Skeleton, Spinner, useLoad } from '../components/ui.tsx'
import { defaultRules, loadCampaigns, loadSchedules, type Schedule as Saved } from '../lib/data.ts'
import { addDays, DAY_NAMES, day, inr, today } from '../lib/format.ts'
import { currentSchedule, overlaps, scheduleRows } from '../lib/scheduleRows.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import type { RunResult } from '../../supabase/functions/_shared/runner.ts'

const STATE_TEXT = { active: 'Active', stopping: 'Stopping', stopped: 'Stopped, originals restored', ended: 'Ended, originals restored' }

export default function Schedule() {
  const [params, setParams] = useSearchParams()
  const lists = useLoad(async () => {
    const [campaigns, schedules] = await Promise.all([loadCampaigns(), loadSchedules()])
    return { campaigns, schedules }
  })
  // The real status on Amazon (read only). The page works without it.
  const amazon = useLoad(async () => {
    const r = await callFunction<{ campaigns: { id: string; globalId?: string; name: string; state: string }[] }>('campaigns', { action: 'list' })
    return new Map(r.campaigns.map((c) => [c.name, { ids: [c.id, c.globalId ?? ''], status: c.state === 'ENABLED' ? 'Active' : 'Paused' }]))
  })
  const trial = useLoad(loadLive)
  useEffect(() => {
    window.addEventListener('live-changed', trial.reload)
    return () => window.removeEventListener('live-changed', trial.reload)
  }, [])
  const [show, setShow] = useState<'All' | 'Active' | 'Paused'>('All')
  const statusOf = (name: string) => amazon.data ? amazon.data.get(name)?.status ?? 'Not on Amazon' : ''
  const [find, setFind] = useState('')
  const shown = (name: string) => (show === 'All' || statusOf(name) === show) && [name, ...(amazon.data?.get(name)?.ids ?? [])].some((v) => v.toLowerCase().includes(find.trim().toLowerCase()))
  // The menu opens the list. The form opens for one campaign or for a new schedule.
  const editing = params.has('campaign') || params.has('schedule')
  const campaignId = params.get('campaign') ?? lists.data?.campaigns[0]?.id ?? ''
  const campaign = lists.data?.campaigns.find((c) => c.id === campaignId)
  const all = lists.data?.schedules ?? []
  const mine = all.filter((s) => s.campaign_id === campaignId).sort((a, b) => a.start_date.localeCompare(b.start_date))
  const pickedId = params.get('schedule') ?? currentSchedule(all, campaignId, today())?.id ?? 'new'
  const saved: Saved | undefined = mine.find((s) => s.id === pickedId)

  /** A new schedule starts from this campaign's own bid and budget, after the dates already taken. */
  function fresh(): ScheduleRules {
    const base = defaultRules()
    const own = currentSchedule(all, campaignId, today())
    const base_bid = own?.base_bid ?? Math.max(1, campaign?.bid ?? base.base_bid)
    const lastEnd = mine.filter((s) => s.state === 'active' || s.state === 'stopping').map((s) => s.end_date).sort().pop()
    const start_date = lastEnd && lastEnd >= today() ? addDays(lastEnd, 1) : today()
    return {
      ...base, start_date, end_date: addDays(start_date, 30), base_bid,
      max_bid: own?.max_bid ?? Math.round(base_bid * 150) / 100,
      daily_budget: own?.daily_budget ?? campaign?.daily_budget ?? base.daily_budget,
    }
  }
  const [rules, setRules] = useState<ScheduleRules>(defaultRules)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  // Other campaigns that get the same schedule. Arrives filled in from the Campaign manager.
  const [also, setAlso] = useState<string[]>(() => params.get('also')?.split(',').filter(Boolean) ?? [])
  const [keepOwn, setKeepOwn] = useState(true)

  useEffect(() => { setRules(saved ?? fresh()) }, [campaignId, saved?.id, lists.data, editing])

  const set = (patch: Partial<ScheduleRules>) => setRules((r) => ({ ...r, ...patch }))
  const setSlot = (i: number, patch: Partial<Slot>) =>
    set({ slots: rules.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) })
  const clash = mine.find((s) => s.id !== saved?.id && (s.state === 'active' || s.state === 'stopping') && overlaps(s, rules))
  const problems = [...validate(rules),
    ...(clash ? [`These dates overlap your schedule of ${day(clash.start_date)} – ${day(clash.end_date)}. Choose other dates, or edit that one.`] : [])]
  const others = (lists.data?.campaigns ?? []).filter((c) => c.id !== campaignId)
  const extra = others.filter((c) => also.includes(c.id))
  const listed = others.filter((c) => shown(c.name))

  async function apply(body: object, done: string) {
    try {
      const r = await callFunction<RunResult & { problems?: string[] }>('scheduler', body)
      setMessage(r.problems?.length ? { kind: 'warn', text: `${done} Not live: ${r.problems.join('; ')}` } : r.failures
        ? { kind: 'error', text: `${done} ${r.failures} change(s) failed; see the Activity log.` }
        : { kind: 'ok', text: done })
    } catch (e) {
      setMessage({ kind: 'warn', text: `${done} It could not be applied right now: ${(e as Error).message}` })
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (problems.length || !campaign) return
    const more = scheduleRows(rules, extra, all, keepOwn, today())
    const count = more.rows.length + 1
    const notes = [
      more.replaced && `${more.replaced} of the other campaigns have a schedule on these dates, which will be replaced.`,
      more.skipped.length && `Skipped, more than one schedule on these dates: ${more.skipped.join(', ')}`,
    ].filter(Boolean).join('\n')
    if (extra.length && !confirm(`Save this schedule for ${count} campaigns?${notes ? `\n\n${notes}` : ''}`)) return
    // Live is the normal way: offered on every save for the campaigns that are not live yet.
    let now = new Set<string>()
    let known = true
    try { now = new Set((await loadLive()).map((t) => t.campaign_id)) } catch { known = false }
    const runsToday = rules.start_date <= today() && rules.end_date >= today()
    const waiting = [campaign.id, ...more.rows.map((r) => r.campaign_id)].filter((id) => !now.has(id))
    const goLive = known && runsToday && waiting.length > 0 && confirm(`REAL MONEY. Turn LIVE on for ${waiting.length === 1 && waiting[0] === campaign.id ? `"${campaign.name}"` : `${waiting.length} campaign(s)`}?\n\n`
      + 'Real bids on Amazon will change. With "off and on automatically" ticked they are also switched off and ON, even if you paused them.\n'
      + 'There are no alerts if something fails.\n\nOK = save and go live\nCancel = save only, Amazon is not changed')
    setBusy(true); setMessage(undefined)
    const { start_date, end_date, days, base_bid, max_bid, daily_budget, auto_off, off_time, on_time, slots, calendar = {} } = rules
    const first = {
      ...(saved ? { id: saved.id } : {}), campaign_id: campaign.id, start_date, end_date, days, base_bid, max_bid, daily_budget,
      auto_off, off_time, on_time, slots, calendar, state: 'active',
    }
    const { data, error } = await supabase.from('schedules')
      .upsert([first, ...more.rows], { defaultToNull: false }).select('id, campaign_id')
    if (error) setMessage({ kind: 'error', text: error.message })
    else {
      const done = count > 1 ? `Schedule saved for ${count} campaigns.` : 'Schedule saved.'
      const note = goLive || now.has(campaign.id) ? 'LIVE on Amazon.' : 'Not live: Amazon is not changed.'
      await apply(goLive ? { action: 'live-on', campaignIds: waiting, acceptRisk: true } : { action: 'run' }, `${done} ${note}`)
      window.dispatchEvent(new Event('live-changed'))
      setAlso([]); setParams({}); window.scrollTo(0, 0)
    }
    lists.reload(); setBusy(false)
  }

  /** A running schedule is first taken off live and stopped, so Amazon is put back before it is deleted. */
  async function remove(s: Saved, isLive = false) {
    const running = s.state === 'active' && s.start_date <= today()
    const name = lists.data?.campaigns.find((c) => c.id === s.campaign_id)?.name ?? 'this campaign'
    if (!confirm(`Delete the schedule of ${name}, ${day(s.start_date)} – ${day(s.end_date)}?` + (isLive
      ? '\n\nIt is LIVE. First live is turned off: the original bids are put back on Amazon, and a campaign the schedule turned off is switched ON.'
      : ''))) return
    setBusy(true); setMessage(undefined)
    try {
      if (isLive) {
        await callFunction('scheduler', { action: 'live-off', campaignId: s.campaign_id })
        window.dispatchEvent(new Event('live-changed'))
        if ((await loadLive()).some((t) => t.campaign_id === s.campaign_id))
          throw new Error('Amazon is not fully put back yet, so nothing was deleted. Try Delete again in 5 minutes.')
      }
      if (running) await callFunction('scheduler', { action: 'stop', scheduleId: s.id })
      if (s.hold || s.hold_paused) {
        // A campaign kept paused for this schedule is switched on again before the schedule is gone.
        const off = await supabase.from('schedules').update({ hold: false, auto_live: false }).eq('id', s.id)
        if (off.error) throw new Error(off.error.message)
        await callFunction('scheduler', { action: 'run' })
        const left = await supabase.from('schedules').select('hold_paused').eq('id', s.id).maybeSingle()
        if (left.data?.hold_paused) throw new Error('The campaign is not switched on again yet, so nothing was deleted. Try Delete again in 5 minutes.')
      }
      const { data, error } = await supabase.from('schedules').delete().eq('id', s.id).select('id')
      if (error) throw new Error(error.message)
      if (!data.length) throw new Error('The schedule is still stopping, so it is not deleted yet. Try Delete again in 5 minutes.')
      setMessage({ kind: 'ok', text: 'Schedule deleted.' })
    } catch (e) {
      setMessage({ kind: 'error', text: (e as Error).message })
    }
    setParams({}); lists.reload(); setBusy(false)
  }

  async function stop() {
    if (!saved || !confirm('Stop this schedule and restore the original bid, budget and status?')) return
    setBusy(true); setMessage(undefined)
    await apply({ action: 'stop', scheduleId: saved.id }, 'Stop requested.')
    setParams({}); window.scrollTo(0, 0)
    lists.reload(); setBusy(false)
  }

  const numberInput = (label: string, key: 'base_bid' | 'max_bid' | 'daily_budget') => (
    <label><span className="label">{label}</span>
      <input className="input" type="number" min={key === 'daily_budget' ? '0.01' : '1'} step="0.01" required value={rules[key] || ''}
        onChange={(e) => set({ [key]: Number(e.target.value) })} /></label>
  )

  return (
    <>
      <PageHeader title={!editing ? 'Bid schedules' : saved ? 'Edit schedule' : 'New schedule'} subtitle="Set when bids go up or down, and when a campaign turns off">
        {editing && <button type="button" className="btn" onClick={() => { setMessage(undefined); setAdding(false); setParams({}) }}>← All schedules</button>}
        {!editing && <RefreshButton busy={lists.refreshing || amazon.refreshing} onClick={() => {
          setMessage(undefined); lists.reload(); amazon.reload(); window.dispatchEvent(new Event('live-changed'))
        }} />}
        <button type="button" className="btn" onClick={() => { setAdding((v) => !v) }}>{adding ? 'Cancel' : 'Add campaign'}</button>
        {!editing && <button type="button" className="btn btn-primary" disabled={!lists.data?.campaigns.length}
          onClick={() => { setMessage(undefined); setParams({ schedule: 'new' }) }}>New schedule</button>}
      </PageHeader>
      {lists.error && <Notice kind="error">{lists.error}</Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      {adding && <AddCampaign onAdded={(id) => { setAdding(false); setMessage(undefined); setParams({ campaign: id }); lists.reload() }} />}

      {editing && campaign && <LivePanel campaignId={campaign.id} campaignName={campaign.name}
        running={mine.some((s) => s.state === 'active' && s.start_date <= today() && s.end_date >= today())}
        onChanged={amazon.reload} />}

      {lists.loading ? <Skeleton label="Loading your schedules…" /> : !campaign ? (
        <div className="card text-sm text-slate-600">No campaigns yet. Add one here, or upload an Excel or CSV report on the Reports page.</div>
      ) : !editing ? (
        <ScheduleList schedules={all} campaigns={lists.data!.campaigns} statusOf={statusOf} busy={busy} onDelete={remove} onChanged={amazon.reload} onReload={lists.reload}
          onOpen={(x) => { setMessage(undefined); setParams({ campaign: x.campaign_id, schedule: x.id }); window.scrollTo(0, 0) }} />
      ) : (
        <form onSubmit={save} className="space-y-4">
          <section className="card">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {(['All', 'Active', 'Paused'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={show === k} disabled={k !== 'All' && !amazon.data}
                  className={`btn py-1.5 ${show === k ? 'border-brand! bg-[#edfdff]! font-bold text-brand' : ''}`} onClick={() => setShow(k)}>
                  {k}{amazon.data && ` (${lists.data!.campaigns.filter((c) => k === 'All' || statusOf(c.name) === k).length})`}
                </button>
              ))}
              <RefreshButton label="Refresh status" busy={amazon.refreshing} onClick={amazon.reload} />
              <input type="search" className="input min-w-48 flex-1" placeholder="Search by name or campaign ID" aria-label="Search campaigns"
                value={find} onChange={(e) => setFind(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
              {amazon.error && <span className="text-xs text-[#c40000]">Status not available: {amazon.error}</span>}
            </div>
            <label className="block"><span className="label">Campaign</span>
              <select className="input" value={campaignId} onChange={(e) => { setMessage(undefined); setParams(saved ? { campaign: e.target.value } : { campaign: e.target.value, schedule: 'new' }) }}>
                {lists.data!.campaigns.filter((c) => c.id === campaignId || shown(c.name)).map((c) =>
                  <option key={c.id} value={c.id}>{c.name}{statusOf(c.name) && ` — ${statusOf(c.name)}`}</option>)}
              </select></label>
            <p className="mt-2 text-sm text-slate-600">
              {statusOf(campaign.name) && <>On Amazon: <strong>{statusOf(campaign.name)}</strong> · </>}Budget: <strong>{inr(campaign.daily_budget)}</strong>
              {saved && <> · Schedule: <strong>{STATE_TEXT[saved.state]}</strong></>}
            </p>
            {find.trim() && (
              <ul className="mt-2 max-h-48 overflow-y-auto rounded border border-[#d5d9d9] text-sm">
                {lists.data!.campaigns.filter((c) => shown(c.name)).map((c) => (
                  <li key={c.id}>
                    <button type="button" className="block w-full cursor-pointer px-3 py-1.5 text-left wrap-anywhere hover:bg-[#edfdff]"
                      onClick={() => { setFind(''); setMessage(undefined); setParams(saved ? { campaign: c.id } : { campaign: c.id, schedule: 'new' }) }}>
                      {c.name}{statusOf(c.name) && ` — ${statusOf(c.name)}`}
                    </button>
                  </li>
                ))}
                {!lists.data!.campaigns.some((c) => shown(c.name)) && <li className="px-3 py-1.5 text-slate-500">No campaign matches.</li>}
              </ul>
            )}
            {others.length > 0 && (
              <details className="mt-3" open={extra.length > 0}>
                <summary className="cursor-pointer text-sm font-bold">Apply to more campaigns ({extra.length} ticked)</summary>
                <label className="mt-2 flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" className="size-4" checked={listed.length > 0 && listed.every((c) => also.includes(c.id))}
                    onChange={(e) => setAlso(e.target.checked
                      ? [...new Set([...also, ...listed.map((c) => c.id)])]
                      : also.filter((id) => !listed.some((c) => c.id === id)))} />Select all shown ({listed.length})
                </label>
                <div className="mt-1 max-h-48 overflow-y-auto rounded border border-[#d5d9d9] p-2">
                  {listed.map((c) => (
                    <label key={c.id} className="flex items-center gap-2 py-1 text-sm wrap-anywhere">
                      <input type="checkbox" className="size-4 shrink-0" checked={also.includes(c.id)}
                        onChange={(e) => setAlso(e.target.checked ? [...also, c.id] : also.filter((id) => id !== c.id))} />{c.name}
                      {statusOf(c.name) && <span className={`badge ml-auto shrink-0 ${statusOf(c.name) === 'Active' ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-700'}`}>{statusOf(c.name)}</span>}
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
            {numberInput('Base bid (₹), preview only', 'base_bid')}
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

          <CalendarRules key={`${campaignId}-${saved?.id ?? 'new'}`} value={rules.calendar ?? {}} onChange={(calendar) => set({ calendar })} />

          <section className="card"><h2 className="card-title mb-2">Preview for today</h2><BidBar rules={rules} /></section>

          {problems.length > 0 && <Notice kind="error"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
          <div className="sticky bottom-0 z-10 flex flex-wrap gap-2 rounded-lg border border-[#d5d9d9] bg-white/95 p-3 shadow-[0_-4px_12px_rgb(15_17_17/0.08)]">
            <button className="btn btn-primary" disabled={busy || problems.length > 0}>{busy && <Spinner />}{busy ? 'Working…' : extra.length ? `Save schedule for ${extra.length + 1} campaigns` : saved && saved.state !== 'active' ? 'Save and restart' : 'Save schedule'}</button>
            {saved && (saved.state === 'stopping' || (saved.state === 'active' && saved.start_date <= today())) &&
              <button type="button" className="btn btn-danger" disabled={busy} onClick={stop}>Stop and restore</button>}
          </div>
        </form>
      )}
    </>
  )
}
