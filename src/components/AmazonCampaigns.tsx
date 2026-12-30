import { Fragment, useEffect, useState } from 'react'
import type { Bidding, LiveCampaign, LiveDetails, State } from '../../supabase/functions/_shared/amazonLive.ts'
import { DEFAULT_MAX_BID, isLargeIncrease } from '../../supabase/functions/_shared/limits.ts'
import { inr } from '../lib/format.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { Notice } from './ui.tsx'

type Target = { kind: 'campaign' | 'adGroup' | 'target'; id: string }
type Value = { state: 'ENABLED' | 'PAUSED' } | { budget: number } | { bid: number } | { bidding: Bidding }

const words = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())
const STRATEGY: Record<string, string> = {
  SALES_DOWN_ONLY: 'Down only', SALES_UP_AND_DOWN: 'Up and down', MANUAL: 'Fixed', RULE_BASED: 'Rule based',
}
const Badge = ({ state }: { state: State }) => (
  <span className={`badge ${state === 'ENABLED' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>{words(state)}</span>
)

/** A rupee amount that can be edited in place. */
function Amount({ value, label, busy, onSave }: { value: number | null; label: string; busy: boolean; onSave: (v: number) => void }) {
  const [draft, setDraft] = useState<string>()
  if (draft === undefined) return (
    <span className="inline-flex items-center gap-2">
      {inr(value)}
      <button type="button" className="font-medium text-brand hover:underline" disabled={busy} aria-label={`Edit ${label}`}
        onClick={() => setDraft(value === null ? '' : String(value))}>Edit</button>
    </span>
  )
  const n = Number(draft)
  return (
    <span className="inline-flex items-center gap-1">
      <input className="input w-24!" type="number" min="0" step="0.01" autoFocus aria-label={label} value={draft}
        onChange={(e) => setDraft(e.target.value)} />
      <button type="button" className="btn btn-primary" disabled={busy || !(n > 0) || n === value}
        onClick={() => { onSave(n); setDraft(undefined) }}>Save</button>
      <button type="button" className="btn" onClick={() => setDraft(undefined)}>Cancel</button>
    </span>
  )
}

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

  const list = (campaigns ?? []).filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))

  return (
    <div className="card mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="card-title">Campaigns on Amazon</h2>
          <p className="text-sm text-slate-600">Sponsored Products, read live from your account. Edits here change your real ads.</p>
        </div>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { setOpen(''); setDetails(undefined); run(fetchList) }}>
          {busy && !campaigns ? 'Loading…' : campaigns ? 'Reload' : 'Show campaigns'}
        </button>
      </div>
      <p className="mt-2 text-sm">Maximum bid for edits: <Amount value={maxBid} label="maximum bid for edits" busy={busy} onSave={saveMaxBid} /></p>
      {message && <div className="mt-3"><Notice kind={message.kind}>{message.text}</Notice></div>}
      {campaigns && (
        <>
          <input className="input my-3 max-w-xs" type="search" placeholder="Find an Amazon campaign" aria-label="Find an Amazon campaign"
            value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Campaign ({list.length})</th><th>State</th><th>Delivery</th><th>Targeting</th><th>Bidding</th><th>Daily budget</th><th>Actions</th></tr></thead>
              <tbody>
                {list.map((c) => (
                  <Fragment key={c.id}>
                    <tr>
                      <td><button type="button" className="font-medium text-brand hover:underline" onClick={() => toggle(c.id)} aria-expanded={open === c.id}>
                        {open === c.id ? '▾' : '▸'} {c.name}</button></td>
                      <td><Badge state={c.state} /></td>
                      <td title={c.reasons.map(words).join(', ')}>{words(c.delivery || '-')}</td>
                      <td>{words(c.targeting)}</td>
                      <td>{STRATEGY[c.strategy] ?? '-'}</td>
                      <td><Amount value={c.budget} label={`daily budget of ${c.name}`} busy={busy}
                        onSave={(budget) => change(c, { kind: 'campaign', id: c.id }, { budget }, `Daily budget: ${inr(c.budget)} → ${inr(budget)}`)} /></td>
                      <td>{flip(c, { kind: 'campaign', id: c.id }, c.state, 'this campaign')}</td>
                    </tr>
                    {open === c.id && (
                      <tr><td colSpan={7} className="bg-[#fafafa]">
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
                {!list.length && <tr><td colSpan={7} className="text-slate-500">{search ? 'No campaign matches.' : 'Amazon returned no enabled or paused campaigns.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
