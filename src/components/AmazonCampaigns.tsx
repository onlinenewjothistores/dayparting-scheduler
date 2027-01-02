import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Bidding, LiveCampaign, LiveDetails, State } from '../../supabase/functions/_shared/amazonLive.ts'
import { DEFAULT_MAX_BID, isLargeIncrease } from '../../supabase/functions/_shared/limits.ts'
import { applyChange, byName, campaignDate, CHANGES, filterCampaigns, QUICK, RANGES, rangeDates, toCsv, VIEWS, type ChangeMode, type Quick, type Range } from '../lib/campaignView.ts'
import { loadReport, type StoredRow } from '../lib/data.ts'
import { acos, count, day, inr, pct, today } from '../lib/format.ts'
import { totals, zero, type Totals } from '../lib/summary.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { loadLive } from './LivePanel.tsx'
import BulkBar from './BulkBar.tsx'
import Trend from './Trend.tsx'
import { Notice, Spinner } from './ui.tsx'

type Target = { kind: 'campaign' | 'adGroup' | 'target'; id: string }
type Value = { state: 'ENABLED' | 'PAUSED' } | { budget: number } | { bid: number } | { bidding: Bidding }

const words = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())
const STRATEGY: Record<string, string> = {
  SALES_DOWN_ONLY: 'Down only', SALES_UP_AND_DOWN: 'Up and down', MANUAL: 'Fixed', RULE_BASED: 'Rule based',
}
const Badge = ({ state }: { state: State }) => (
  <span className={`badge ${state === 'ENABLED' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>{words(state)}</span>
)

/** A rupee amount that can be edited in place: a new value, or a change by ₹ or %. */
function Amount({ value, label, busy, onSave }: { value: number | null; label: string; busy: boolean; onSave: (v: number) => void }) {
  const [draft, setDraft] = useState<string>()
  const [mode, setMode] = useState<ChangeMode>('set')
  if (draft === undefined) return (
    <span className="inline-flex items-center gap-2">
      {inr(value)}
      <button type="button" className="font-medium text-brand hover:underline" disabled={busy} aria-label={`Edit ${label}`}
        onClick={() => { setMode('set'); setDraft(value === null ? '' : String(value)) }}>Edit</button>
    </span>
  )
  const n = value === null || mode === 'set' ? Number(draft) : applyChange(value, mode, Number(draft))
  return (
    <span className="inline-flex items-center gap-1">
      {value !== null && (
        <select className="input w-auto!" aria-label={`How to change ${label}`} value={mode}
          onChange={(e) => { const next = e.target.value as ChangeMode; setMode(next); setDraft(next === 'set' ? String(value) : '') }}>
          {CHANGES.map(([k, text]) => <option key={k} value={k}>{text}</option>)}
        </select>
      )}
      <input className="input w-24!" type="number" min="0" step="0.01" autoFocus aria-label={label} value={draft}
        onChange={(e) => setDraft(e.target.value)} />
      {mode !== 'set' && draft !== '' && <span className="text-slate-500">= {inr(n)}</span>}
      <button type="button" className="btn btn-primary" disabled={busy || !(n > 0) || n === value}
        onClick={() => { onSave(n); setDraft(undefined) }}>Save</button>
      <button type="button" className="btn" onClick={() => setDraft(undefined)}>Cancel</button>
    </span>
  )
}

/** Optional columns of the campaign table. */
const COLUMNS: { key: string; label: string; cell: (c: LiveCampaign, t: Totals) => string | number }[] = [
  { key: 'type', label: 'Type', cell: (c) => `Sponsored Products · ${words(c.targeting)}` },
  { key: 'start', label: 'Start date', cell: (c) => campaignDate(c.start) || '—' },
  { key: 'end', label: 'End date', cell: (c) => campaignDate(c.end) || 'No end date' },
  { key: 'bidding', label: 'Bidding', cell: (c) => STRATEGY[c.strategy] ?? '-' },
  { key: 'impressions', label: 'Impressions', cell: (_, t) => count(t.impressions) },
  { key: 'clicks', label: 'Clicks', cell: (_, t) => count(t.clicks) },
  { key: 'orders', label: 'Purchases', cell: (_, t) => count(t.orders) },
  { key: 'spend', label: 'Total cost', cell: (_, t) => inr(t.spend) },
  { key: 'sales', label: 'Sales', cell: (_, t) => inr(t.sales) },
  { key: 'cpc', label: 'CPC', cell: (_, t) => inr(t.clicks ? t.spend / t.clicks : null) },
  { key: 'acos', label: 'ACOS', cell: (_, t) => pct(acos(t.spend, t.sales)) },
]
const HIDDEN_KEY = 'campaign-hidden-columns'

const PLACES = [['topOfSearch', 'Top of search'], ['restOfSearch', 'Rest of search'], ['productPages', 'Product pages']] as const

/** Bidding strategy and placement adjustments, saved together. */
function BiddingForm({ campaign, busy, onSave }: { campaign: LiveCampaign; busy: boolean; onSave: (b: Bidding, what: string) => void }) {
  const start: Bidding = { strategy: campaign.strategy, topOfSearch: campaign.topOfSearch, restOfSearch: campaign.restOfSearch, productPages: campaign.productPages }
  const [draft, setDraft] = useState(start)
  const changed = JSON.stringify(draft) !== JSON.stringify(start)
  const valid = PLACES.every(([k]) => Number.isInteger(draft[k]) && draft[k] >= 0 && draft[k] <= 900)
  if (campaign.strategy === 'RULE_BASED')
    return <p className="text-slate-600">This campaign uses rule based bidding. Change it in the Amazon Ads console.</p>
  const save = () => onSave(draft, [
    draft.strategy !== start.strategy && `Bidding strategy: ${STRATEGY[start.strategy] ?? '-'} → ${STRATEGY[draft.strategy]}`,
    ...PLACES.map(([k, label]) => draft[k] !== start[k] && `${label}: ${start[k]}% → ${draft[k]}%`),
  ].filter(Boolean).join('\n'))
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-[#d5d9d9] bg-white p-3">
      <label className="block"><span className="label">Bidding strategy</span>
        <select className="input w-auto" value={draft.strategy} onChange={(e) => setDraft({ ...draft, strategy: e.target.value })}>
          {Object.entries(STRATEGY).filter(([k]) => k !== 'RULE_BASED').map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select></label>
      {PLACES.map(([k, label]) => (
        <label key={k} className="block"><span className="label">{label} +%</span>
          <input className="input w-24!" type="number" min="0" max="900" step="1" value={draft[k]}
            onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })} /></label>
      ))}
      <button type="button" className="btn btn-primary" disabled={busy || !changed || !valid} onClick={save}>Save bidding</button>
    </div>
  )
}

export default function AmazonCampaigns() {
  // Campaigns whose schedules are changing real bids: name, and whether the schedule turned it off.
  const [live, setLive] = useState(new Map<string, boolean>())
  useEffect(() => {
    (async () => {
      const trials = await loadLive()
      if (!trials.length) return
      const { data } = await supabase.from('campaigns').select('id, name').in('id', trials.map((t) => t.campaign_id))
      setLive(new Map((data ?? []).map((c) => [c.name, !!trials.find((t) => t.campaign_id === c.id)?.paused_by_app])))
    })().catch(() => {})
  }, [])
  const [campaigns, setCampaigns] = useState<LiveCampaign[]>()
  const [details, setDetails] = useState<LiveDetails>()
  const [open, setOpen] = useState('')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>()

  const [maxBid, setMaxBid] = useState(DEFAULT_MAX_BID)
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMaxBid(Number(data.user?.user_metadata?.max_edit_bid) || DEFAULT_MAX_BID))
  }, [])
  const saveMaxBid = (v: number) => run(async () => {
    const { error } = await supabase.auth.updateUser({ data: { max_edit_bid: v } })
    if (error) throw new Error(error.message)
    setMaxBid(v)
  })

  const [state, setState] = useState<'' | 'ENABLED' | 'PAUSED'>('')
  const [picked, setPicked] = useState<string[]>([])
  const [quick, setQuick] = useState<Quick>('')
  const [range, setRange] = useState<Range>('Last 14 days')
  const [custom, setCustom] = useState<[string, string]>(() => rangeDates('Last 14 days', today()))
  const [from, to] = range === 'Custom' ? custom : rangeDates(range, today())
  const [rows, setRows] = useState<StoredRow[]>([])
  const [rowsError, setRowsError] = useState('')
  const [hidden, setHidden] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') } catch { return [] }
  })
  const loaded = campaigns !== undefined
  useEffect(() => {
    if (!loaded) return
    let current = true
    loadReport(from)
      .then((r) => { if (current) { setRows(r.filter((x) => x.date <= to)); setRowsError('') } })
      .catch((e: Error) => { if (current) { setRows([]); setRowsError(e.message) } })
    return () => { current = false }
  }, [loaded, from, to])
  const toggleColumn = (key: string) => {
    const next = hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key]
    saveHidden(next)
  }
  const saveHidden = (next: string[]) => {
    setHidden(next)
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(next))
  }
  const view = Object.keys(VIEWS).find((v) => COLUMNS.every((c) => VIEWS[v].includes(c.key) !== hidden.includes(c.key))) ?? 'Custom'

  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage(undefined)
    try { await action() } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }) }
    setBusy(false)
  }
  const fetchList = async () => setCampaigns((await callFunction<{ campaigns: LiveCampaign[] }>('campaigns', { action: 'list' })).campaigns)
  const fetchDetails = async (campaignId: string) => setDetails(await callFunction<LiveDetails>('campaigns', { action: 'details', campaignId }))

  const toggle = (id: string) => {
    setDetails(undefined)
    if (open === id) return setOpen('')
    setOpen(id); run(() => fetchDetails(id))
  }

  function change(c: LiveCampaign, target: Target, value: Value, what: string, before?: number | null) {
    const bid = 'bid' in value ? value.bid : undefined
    if (bid !== undefined && bid > maxBid && bid > (before ?? 0))
      return setMessage({ kind: 'error', text: `${inr(bid)} is above your maximum bid of ${inr(maxBid)}.` })
    if (!confirm(`This changes your LIVE Amazon ads.\n\nCampaign: ${c.name}\n${what}\n\nContinue?`)) return
    const large = bid !== undefined && isLargeIncrease(before ?? 0, bid)
    if (large && !confirm(`LARGE INCREASE\n\nThe bid goes from ${inr(before)} to ${inr(bid)}, which can raise your spend quickly.\n\nAre you sure?`)) return
    run(async () => {
      try {
        const r = await callFunction<{ logged: boolean }>('campaigns', { action: 'change', campaignId: c.id, campaignName: c.name, ...target, ...value, ...(large ? { confirmLarge: true } : {}) })
        setMessage({ kind: 'ok', text: r.logged ? 'Changed on Amazon.' : 'Changed on Amazon, but it could not be written to History.' })
      } finally {
        // Show what Amazon has now, whether or not the change worked.
        await fetchList()
        if (open === c.id) await fetchDetails(c.id)
      }
    })
  }

  const flip = (c: LiveCampaign, target: Target, state: State, name: string) => {
    const next = state === 'ENABLED' ? 'PAUSED' : 'ENABLED'
    return (
      <button type="button" className="btn" disabled={busy}
        onClick={() => change(c, target, { state: next }, `${next === 'PAUSED' ? 'Pause' : 'Enable'} ${name}`)}>
        {next === 'PAUSED' ? 'Pause' : 'Enable'}
      </button>
    )
  }

  const stats = byName(rows)
  const list = filterCampaigns(campaigns ?? [], stats, { search, state, quick })
  const columns = COLUMNS.filter((c) => !hidden.includes(c.key))
  const span = columns.length + 5
  // Only what is on screen can be acted on, so a filter never hides a selected campaign.
  const selected = list.filter((c) => picked.includes(c.id))
  const names = new Set(list.map((c) => c.name))
  const shown = rows.filter((r) => names.has(r.campaign_name))
  const sum = totals(shown)
  const daily = new Map<string, { date: string; spend: number; sales: number }>()
  for (const r of shown) {
    const p = daily.get(r.date) ?? { date: r.date, spend: 0, sales: 0 }
    p.spend += r.spend; p.sales += r.sales
    daily.set(r.date, p)
  }
  const points = [...daily.values()].sort((a, b) => a.date.localeCompare(b.date))
  const summary: [string, string][] = [
    ['Impressions', count(sum.impressions)], ['Clicks', count(sum.clicks)], ['Purchases', count(sum.orders)],
    ['Purchase rate', pct(sum.clicks ? (sum.orders / sum.clicks) * 100 : null)], ['Sales', inr(sum.sales)],
    ['CPC', inr(sum.clicks ? sum.spend / sum.clicks : null)], ['Total cost', inr(sum.spend)],
  ]
  const exportCsv = () => {
    const csv = toCsv([['Campaign name', 'Active', 'Status', 'Daily budget', ...columns.map((c) => c.label)],
      ...list.map((c) => [c.name, words(c.state), words(c.delivery || '-'), c.budget ?? '', ...columns.map((k) => k.cell(c, stats.get(c.name) ?? zero()))])])
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv' }))
    a.download = `campaigns-${today()}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="card mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="card-title">Campaigns on Amazon</h2>
          <p className="text-sm text-slate-600">Sponsored Products, read live from your account. Edits here change your real ads.</p>
        </div>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { setOpen(''); setDetails(undefined); run(fetchList) }}>
          {busy && <Spinner className="size-3.5" />}{busy && !campaigns ? 'Loading…' : busy ? 'Working…' : campaigns ? 'Reload' : 'Show campaigns'}
        </button>
      </div>
      <p className="mt-2 text-sm">Maximum bid for edits: <Amount value={maxBid} label="maximum bid for edits" busy={busy} onSave={saveMaxBid} /></p>
      {message && <div className="mt-3"><Notice kind={message.kind}>{message.text}</Notice></div>}
      {campaigns && (
        <>
          <div className="my-3 grid grid-cols-2 gap-3 rounded-lg border border-[#d5d9d9] p-3 sm:grid-cols-4 xl:grid-cols-8">
            <div className="col-span-2 space-y-1 sm:col-span-1">
              <label className="block"><span className="label">Date range</span>
                <select className="input" value={range} onChange={(e) => {
                  const next = e.target.value as Range
                  if (next === 'Custom') setCustom([from, to])
                  setRange(next)
                }}>
                  {RANGES.map((r) => <option key={r}>{r}</option>)}
                </select></label>
              {range === 'Custom' ? (
                <>
                  <input className="input" type="date" aria-label="From date" value={custom[0]} max={custom[1]}
                    onChange={(e) => e.target.value && setCustom([e.target.value, custom[1]])} />
                  <input className="input" type="date" aria-label="To date" value={custom[1]} min={custom[0]} max={today()}
                    onChange={(e) => e.target.value && setCustom([custom[0], e.target.value])} />
                </>
              ) : <p className="text-xs text-slate-500">{day(from)} – {day(to)}</p>}
            </div>
            {summary.map(([label, value]) => (
              <div key={label}><p className="text-[13px] text-[#565959]">{label}</p><p className="text-lg font-bold tabular-nums">{value}</p></div>
            ))}
          </div>
          <p className="text-xs text-slate-500">Figures come from the reports you synced or uploaded, matched by campaign name.</p>
          {rowsError && <div className="mt-2"><Notice kind="error">{rowsError}</Notice></div>}
          {points.length > 1 && (
            <details className="mt-3 rounded-lg border border-[#d5d9d9] p-3">
              <summary className="cursor-pointer text-sm font-bold">Performance chart</summary>
              <div className="mt-3"><Trend points={points} /></div>
            </details>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {QUICK.map(([key, label]) => (
              <button key={key} type="button" aria-pressed={quick === key} onClick={() => setQuick(quick === key ? '' : key)}
                className={`btn ${quick === key ? 'border-brand! bg-[#edfdff]! font-bold text-brand' : ''}`}>{label}</button>
            ))}
          </div>
          <div className="my-3 flex flex-wrap items-center gap-2 border-y border-[#d5d9d9] py-3">
            <button type="button" className="btn btn-primary" onClick={() => document.getElementById('create-campaign')?.scrollIntoView({ behavior: 'smooth' })}>Create campaign</button>
            <input className="input max-w-xs" type="search" placeholder="Search by name or ID" aria-label="Find an Amazon campaign"
              value={search} onChange={(e) => setSearch(e.target.value)} />
            <select className="input w-auto!" aria-label="Active status" value={state} onChange={(e) => setState(e.target.value as typeof state)}>
              <option value="">Active status: All</option>
              <option value="ENABLED">Active status: Enabled</option>
              <option value="PAUSED">Active status: Paused</option>
            </select>
            {(search || state || quick) && <button type="button" className="font-medium text-brand hover:underline"
              onClick={() => { setSearch(''); setState(''); setQuick('') }}>Remove all</button>}
            <select className="input w-auto! sm:ml-auto" aria-label="View" value={view}
              onChange={(e) => saveHidden(COLUMNS.filter((c) => !VIEWS[e.target.value].includes(c.key)).map((c) => c.key))}>
              {Object.keys(VIEWS).map((v) => <option key={v} value={v}>View: {v}</option>)}
              {view === 'Custom' && <option value="Custom" disabled>View: Custom</option>}
            </select>
            <details className="relative">
              <summary className="btn list-none">Columns ▾</summary>
              <div className="absolute z-10 mt-1 w-44 rounded-lg border border-[#d5d9d9] bg-white p-2 shadow-lg sm:right-0">
                {COLUMNS.map((c) => (
                  <label key={c.key} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input type="checkbox" checked={!hidden.includes(c.key)} onChange={() => toggleColumn(c.key)} />{c.label}
                  </label>
                ))}
              </div>
            </details>
            <details className="relative">
              <summary className="btn list-none" aria-label="Table options">⚙</summary>
              <div className="absolute right-0 z-10 mt-1 w-48 rounded-lg border border-[#d5d9d9] bg-white p-3 text-sm shadow-lg">
                <p className="font-bold">Current table data</p>
                <button type="button" className="mb-2 block cursor-pointer py-1 text-brand hover:underline disabled:opacity-50" disabled={!list.length} onClick={exportCsv}>Download</button>
                <p className="border-t border-[#d5d9d9] pt-2 font-bold">Reporting</p>
                <Link className="block py-1 text-brand hover:underline" to="/reports">Create report</Link>
              </div>
            </details>
          </div>
          {selected.length > 0 && <BulkBar selected={selected} maxBid={maxBid} onDone={fetchList} onClear={() => setPicked([])} />}
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th><input type="checkbox" className="size-4" aria-label="Select all campaigns"
                checked={list.length > 0 && selected.length === list.length}
                onChange={(e) => setPicked(e.target.checked ? list.map((c) => c.id) : [])} /></th><th>Active</th><th>Campaign name ({list.length})</th><th>Status</th><th>Daily budget</th>
                {columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
              <tbody>
                {list.map((c) => (
                  <Fragment key={c.id}>
                    <tr>
                      <td><input type="checkbox" className="size-4" aria-label={`Select ${c.name}`} checked={picked.includes(c.id)}
                        onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((id) => id !== c.id))} /></td>
                      <td>
                        <button type="button" role="switch" aria-checked={c.state === 'ENABLED'} aria-label={`${c.name} active`} disabled={busy}
                          onClick={() => { const on = c.state !== 'ENABLED'; change(c, { kind: 'campaign', id: c.id }, { state: on ? 'ENABLED' : 'PAUSED' }, `${on ? 'Enable' : 'Pause'} this campaign`) }}
                          className={`relative h-5 w-9 cursor-pointer rounded-full transition-colors disabled:opacity-50 ${c.state === 'ENABLED' ? 'bg-brand' : 'bg-slate-300'}`}>
                          <span className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform ${c.state === 'ENABLED' ? 'translate-x-4' : ''}`} />
                        </button>
                      </td>
                      <td><button type="button" className="font-medium text-brand hover:underline" onClick={() => toggle(c.id)} aria-expanded={open === c.id}>
                        {open === c.id ? '▾' : '▸'} {c.name}</button>
                        {live.has(c.name) && <span className="badge ml-2 bg-[#c40000] text-white">LIVE{live.get(c.name) ? ' · off by schedule' : ''}</span>}
                        <span className="block pl-3 text-[11px] text-slate-500">{c.id}{c.globalId && ` · ${c.globalId}`}</span></td>
                      <td title={c.reasons.map(words).join(', ')}>{words(c.delivery || '-')}</td>
                      <td><Amount value={c.budget} label={`daily budget of ${c.name}`} busy={busy}
                        onSave={(budget) => change(c, { kind: 'campaign', id: c.id }, { budget }, `Daily budget: ${inr(c.budget)} → ${inr(budget)}`)} /></td>
                      {columns.map((k) => <td key={k.key}>{k.cell(c, stats.get(c.name) ?? zero())}</td>)}
                    </tr>
                    {open === c.id && (
                      <tr><td colSpan={span} className="bg-[#fafafa]">
                        {!details ? <p className="py-2 text-slate-500">{busy ? 'Loading details…' : 'No details loaded.'}</p> : (
                          <div className="space-y-4 py-2">
                            <BiddingForm key={JSON.stringify(c)} campaign={c} busy={busy}
                              onSave={(bidding, what) => change(c, { kind: 'campaign', id: c.id }, { bidding }, what)} />
                            {details.adGroups.map((g) => (
                              <div key={g.id} className="rounded-lg border border-[#d5d9d9] bg-white p-3">
                                <div className="flex flex-wrap items-center gap-3">
                                  <b>{g.name}</b> <Badge state={g.state} />
                                  <span>Default bid: <Amount value={g.bid} label={`default bid of ${g.name}`} busy={busy}
                                    onSave={(bid) => change(c, { kind: 'adGroup', id: g.id }, { bid }, `Ad group "${g.name}" default bid: ${inr(g.bid)} → ${inr(bid)}`, g.bid)} /></span>
                                  {g.state !== 'ARCHIVED' && flip(c, { kind: 'adGroup', id: g.id }, g.state, `ad group "${g.name}"`)}
                                </div>
                                <p className="mt-2 text-slate-600">Products: {details.ads.filter((a) => a.adGroupId === g.id && a.state !== 'ARCHIVED').map((a) => `${a.product} (${words(a.state)})`).join(', ') || 'none'}</p>
                                <table className="table mt-2">
                                  <thead><tr><th>Keyword / target</th><th>Match</th><th>State</th><th>Bid</th><th>Actions</th></tr></thead>
                                  <tbody>
                                    {details.targets.filter((t) => t.adGroupId === g.id && t.state !== 'ARCHIVED').map((t) => (
                                      <tr key={t.id}>
                                        <td>{t.label}{t.negative && <span className="badge ml-2 bg-red-100 text-red-800">Negative</span>}</td>
                                        <td>{words(t.match)}</td>
                                        <td><Badge state={t.state} /></td>
                                        <td>{t.negative ? '-' : <Amount value={t.bid} label={`bid for ${t.label}`} busy={busy}
                                          onSave={(bid) => change(c, { kind: 'target', id: t.id }, { bid }, `Bid for "${t.label}": ${inr(t.bid)} → ${inr(bid)}`, t.bid)} />}</td>
                                        <td>{!t.negative && flip(c, { kind: 'target', id: t.id }, t.state, `"${t.label}"`)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ))}
                            {!details.adGroups.length && <p className="text-slate-500">This campaign has no ad groups.</p>}
                          </div>
                        )}
                      </td></tr>
                    )}
                  </Fragment>
                ))}
                {!list.length && <tr><td colSpan={span} className="text-slate-500">{search || state || quick ? 'No campaign matches.' : 'Amazon returned no enabled or paused campaigns.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
