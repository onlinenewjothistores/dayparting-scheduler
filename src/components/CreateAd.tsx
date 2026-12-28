import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { validateAd, type AdInput, type AdResult, type BidStrategy, type Keyword, type MatchType } from '../../supabase/functions/_shared/amazon.ts'
import { inr, today } from '../lib/format.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import Icon from './Icon.tsx'
import { Notice, useLoad } from './ui.tsx'

const MATCH: Record<MatchType, string> = { BROAD: 'Broad', PHRASE: 'Phrase', EXACT: 'Exact' }
const STRATEGIES: [BidStrategy, string, string][] = [
  ['SALES_DOWN_ONLY', 'Dynamic bids - down only', 'Amazon lowers your bid when a sale is less likely.'],
  ['SALES_UP_AND_DOWN', 'Dynamic bids - up and down', 'Amazon raises (up to 100%) or lowers your bid.'],
  ['MANUAL', 'Fixed bids', 'Your exact bid, plus any placement adjustment.'],
]
const fresh = (): AdInput => ({
  name: '', startDate: today(), endDate: '', dailyBudget: 500, targeting: 'MANUAL', bidStrategy: 'SALES_DOWN_ONLY',
  topOfSearch: 0, restOfSearch: 0, productPages: 0, adGroupName: 'Ad group 1', bid: 10,
  productIdType: 'SKU', productIds: [], keywords: [], negativeKeywords: [], negativeMatchType: 'EXACT',
})
const lines = (s: string) => [...new Set(s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean))]

function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 rounded-lg border border-[#d5d9d9]">
      <div className="border-b border-[#d5d9d9] bg-[#fafafa] px-4 py-2.5">
        <h3 className="text-sm font-bold">{n}. {title}</h3>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
      <div className="p-4">{children}</div>
    </fieldset>
  )
}

function Choice({ checked, onSelect, name, title, text }: { checked: boolean; onSelect: () => void; name: string; title: string; text: string }) {
  return (
    <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${checked ? 'border-brand bg-[#edfdff]' : 'border-[#d5d9d9]'}`}>
      <input type="radio" name={name} className="mt-1" checked={checked} onChange={onSelect} />
      <span><span className="block text-sm font-bold">{title}</span><span className="block text-xs text-slate-500">{text}</span></span>
    </label>
  )
}

export default function CreateAd({ onCreated }: { onCreated?: () => void }) {
  const settings = useLoad(async () => {
    const { data } = await supabase.from('amazon_settings').select('client_id,profile_id,has_client_secret,has_refresh_token').maybeSingle()
    return !!(data?.client_id && data.profile_id && data.has_client_secret && data.has_refresh_token)
  })
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const [ad, setAd] = useState<AdInput>(fresh)
  const [products, setProducts] = useState('')
  const [keywordText, setKeywordText] = useState('')
  const [negativeText, setNegativeText] = useState('')
  const [matches, setMatches] = useState<MatchType[]>(['BROAD', 'PHRASE', 'EXACT'])
  const set = (patch: Partial<AdInput>) => setAd((a) => ({ ...a, ...patch }))

  const manual = ad.targeting === 'MANUAL'
  const input: AdInput = {
    ...ad, name: ad.name.trim(), productIds: lines(products),
    keywords: manual ? ad.keywords : [], negativeKeywords: lines(negativeText),
  }
  const problems = validateAd(input, today())

  function addKeywords() {
    const added: Keyword[] = []
    for (const text of lines(keywordText))
      for (const matchType of matches)
        if (!ad.keywords.some((k) => k.text === text && k.matchType === matchType)) added.push({ text, matchType, bid: ad.bid })
    set({ keywords: [...ad.keywords, ...added] })
    setKeywordText('')
  }

  async function launch(e: FormEvent) {
    e.preventDefault()
    if (problems.length) return setMessage({ kind: 'error', text: problems.join(' ') })
    if (!confirm(`Create "${input.name}" on your REAL Amazon account?\nDaily budget ${inr(input.dailyBudget)}, default bid ${inr(input.bid)}.\nIt is created paused, so it will not spend until you turn it on.`)) return
    setBusy(true); setMessage(undefined)
    try {
      const r = await callFunction<AdResult>('ads', input)
      setMessage(r.ok
        ? { kind: 'ok', text: `Created on Amazon, paused (campaign ID ${r.campaignId}). Check it in the Amazon Ads console, then turn it on there.` }
        : r.campaignId
          ? { kind: 'warn', text: `Campaign ${r.campaignId} was created (paused) but is incomplete. Finish it in the Amazon Ads console. ${r.errors.join(' ')}` }
          : { kind: 'error', text: `Nothing was created. ${r.errors.join(' ')}` })
      if (r.campaignId) { setAd(fresh()); setProducts(''); setNegativeText('') }
      onCreated?.()
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message })
    }
    setBusy(false)
  }

  const num = (label: string, key: 'dailyBudget' | 'bid' | 'topOfSearch' | 'restOfSearch' | 'productPages', step = '0.01') => (
    <label><span className="label">{label}</span>
      <input className="input" type="number" min="0" step={step} value={ad[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} /></label>
  )

  return (
    <section className="card mb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="card-title">Create campaign</h2>
          <p className="text-sm text-slate-500">Sponsored Products, India. Uses your Amazon Ads API access.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setOpen((o) => !o)}>
          {open ? 'Cancel' : <><Icon name="plus" className="size-4" /> Create campaign</>}
        </button>
      </div>
      {message && <div className="mt-4"><Notice kind={message.kind}>{message.text}</Notice></div>}
      {open && (
        <form onSubmit={launch} className="mt-4 space-y-4">
          {settings.data === false && (
            <Notice kind="warn">Amazon is not connected yet. <Link className="font-medium underline" to="/settings">Add your API details in Settings</Link>.</Notice>
          )}

          <Step n={1} title="Settings">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="sm:col-span-2 lg:col-span-4"><span className="label">Campaign name</span><input className="input" maxLength={128} value={ad.name} onChange={(e) => set({ name: e.target.value })} /></label>
              <label><span className="label">Start date</span><input className="input" type="date" min={today()} value={ad.startDate} onChange={(e) => set({ startDate: e.target.value })} /></label>
              <label><span className="label">End date (optional)</span><input className="input" type="date" min={ad.startDate} value={ad.endDate} onChange={(e) => set({ endDate: e.target.value })} /></label>
              {num('Daily budget (₹)', 'dailyBudget')}
            </div>
            <p className="label mt-4">Targeting</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Choice name="targeting" checked={!manual} onSelect={() => set({ targeting: 'AUTO' })} title="Automatic targeting" text="Amazon chooses keywords and products for you." />
              <Choice name="targeting" checked={manual} onSelect={() => set({ targeting: 'MANUAL' })} title="Manual targeting" text="You choose the keywords and their bids." />
            </div>
          </Step>

          <Step n={2} title="Campaign bidding strategy">
            <div className="grid gap-2 lg:grid-cols-3">
              {STRATEGIES.map(([value, title, text]) => (
                <Choice key={value} name="strategy" checked={ad.bidStrategy === value} onSelect={() => set({ bidStrategy: value })} title={title} text={text} />
              ))}
            </div>
            <p className="label mt-4">Adjust bids by placement (% increase, 0 to 900)</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {num('Top of search (%)', 'topOfSearch', '1')}{num('Rest of search (%)', 'restOfSearch', '1')}{num('Product pages (%)', 'productPages', '1')}
            </div>
          </Step>

          <Step n={3} title="Ad group">
            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className="label">Ad group name</span><input className="input" maxLength={128} value={ad.adGroupName} onChange={(e) => set({ adGroupName: e.target.value })} /></label>
              {num('Default bid (₹)', 'bid')}
            </div>
          </Step>

          <Step n={4} title="Products" hint="Enter the SKUs or ASINs to advertise, one per line.">
            <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
              <label><span className="label">Add by</span><select className="input" value={ad.productIdType} onChange={(e) => set({ productIdType: e.target.value as 'SKU' | 'ASIN' })}><option>SKU</option><option>ASIN</option></select></label>
              <label><span className="label">{ad.productIdType}s ({input.productIds.length} added)</span><textarea className="input" rows={3} value={products} onChange={(e) => setProducts(e.target.value)} /></label>
            </div>
          </Step>

          {manual && (
            <Step n={5} title="Keyword targeting" hint="Pick match types, type keywords, then Add. You can change each bid.">
              <div className="mb-2 flex flex-wrap gap-4 text-sm">
                {(Object.keys(MATCH) as MatchType[]).map((m) => (
                  <label key={m} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={matches.includes(m)} onChange={(e) => setMatches(e.target.checked ? [...matches, m] : matches.filter((x) => x !== m))} />{MATCH[m]}
                  </label>
                ))}
              </div>
              <textarea className="input" rows={3} placeholder="One keyword per line" aria-label="Keywords" value={keywordText} onChange={(e) => setKeywordText(e.target.value)} />
              <button type="button" className="btn mt-2" disabled={!lines(keywordText).length || !matches.length} onClick={addKeywords}>Add keywords</button>
              {ad.keywords.length > 0 && (
                <div className="mt-3 max-h-72 overflow-auto">
                  <table className="table">
                    <thead><tr><th>Keyword</th><th>Match type</th><th>Bid (₹)</th><th><button type="button" className="cursor-pointer text-brand" onClick={() => set({ keywords: [] })}>Remove all</button></th></tr></thead>
                    <tbody>{ad.keywords.map((k, i) => (
                      <tr key={`${k.text}|${k.matchType}`}>
                        <td>{k.text}</td><td>{MATCH[k.matchType]}</td>
                        <td><input className="input w-24" type="number" min="0.01" step="0.01" aria-label={`Bid for ${k.text}`} value={k.bid}
                          onChange={(e) => set({ keywords: ad.keywords.map((x, j) => (j === i ? { ...x, bid: Number(e.target.value) } : x)) })} /></td>
                        <td><button type="button" className="cursor-pointer text-[#c40000]" onClick={() => set({ keywords: ad.keywords.filter((_, j) => j !== i) })}>Remove</button></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </Step>
          )}

          <Step n={manual ? 6 : 5} title="Negative keyword targeting (optional)" hint="Your ad will not show for these searches.">
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
              <label><span className="label">Match type</span><select className="input" value={ad.negativeMatchType} onChange={(e) => set({ negativeMatchType: e.target.value as 'EXACT' | 'PHRASE' })}><option value="EXACT">Negative exact</option><option value="PHRASE">Negative phrase</option></select></label>
              <label><span className="label">Negative keywords (one per line)</span><textarea className="input" rows={3} value={negativeText} onChange={(e) => setNegativeText(e.target.value)} /></label>
            </div>
          </Step>

          <Step n={manual ? 7 : 6} title="Review and launch">
            <p className="text-sm">
              <strong>{input.name || 'Unnamed campaign'}</strong> · {manual ? 'Manual' : 'Automatic'} · {inr(ad.dailyBudget)} per day · default bid {inr(ad.bid)} · {input.productIds.length} product(s)
              {manual && <> · {ad.keywords.length} keyword(s)</>} · {input.negativeKeywords.length} negative(s)
            </p>
            {problems.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-slate-500">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
            <button className="btn btn-primary mt-3" disabled={busy || settings.data !== true || problems.length > 0}>{busy ? 'Creating…' : 'Launch campaign (paused)'}</button>
          </Step>
        </form>
      )}
    </section>
  )
}
