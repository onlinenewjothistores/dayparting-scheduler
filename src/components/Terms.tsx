import { useEffect, useState } from 'react'
import type { TermKind, TermRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { acos, count, dateTime, inr, pct } from '../lib/format.ts'
import { add, zero } from '../lib/summary.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { asinIn, brandIn, type Tags } from '../lib/tags.ts'
import { Notice, Spinner, useLoad } from './ui.tsx'
import Tag, { Colour } from './Tag.tsx'

export const KINDS: Record<TermKind, { title: string; first: string; by: string }> = {
  keywords: { title: 'Keywords', first: 'Keyword or target', by: 'Match' },
  searchTerms: { title: 'Search terms', first: 'What shoppers typed', by: 'Matched keyword' },
  products: { title: 'Products', first: 'Your ASIN', by: 'SKU' },
}
export interface Saved { kind: TermKind; report_id: string | null; synced_at: string | null; rows: TermRow[]; last_error: string | null }

/** The saved figures, and a button that asks Amazon for new ones. Checks every 20 seconds while waiting. */
export function useTerms() {
  const state = useLoad(async () => {
    const { data, error } = await supabase.from('term_reports').select('kind,report_id,synced_at,rows,last_error')
    if (error) throw new Error(error.message)
    return data as Saved[]
  })
  const [error, setError] = useState('')
  const [asking, setAsking] = useState<TermKind>()
  const pending = (state.data ?? []).filter((s) => s.report_id).map((s) => s.kind).join()
  const { reload } = state

  useEffect(() => {
    if (!pending) return
    const timer = setInterval(async () => {
      try {
        for (const kind of pending.split(',')) {
          const r = await callFunction<{ waiting: boolean }>('campaigns', { action: 'terms-check', kind })
          if (!r.waiting) reload()
        }
        setError('')
      } catch (e) { setError((e as Error).message); reload() }
    }, 20_000)
    return () => clearInterval(timer)
  }, [pending, reload])

  async function get(kind: TermKind) {
    setError(''); setAsking(kind)
    try { await callFunction('campaigns', { action: 'terms-start', kind }); reload() }
    catch (e) { setError((e as Error).message) }
    setAsking(undefined)
  }
  return { saved: state.data, loading: state.loading, error: error || state.error, asking, pending, get }
}

/** Brand, ASIN owner and colour of one row, from your own lists. */
function tagsOf(kind: TermKind, value: string, tags: Tags, mine: Set<string>) {
  const asin = asinIn(value)
  const product = tags.products.get(asin)
  const own = brandIn(value, tags.own), other = brandIn(value, tags.competitors)
  return (
    <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
      {own && <Tag tone="own">Your brand</Tag>}
      {other && <Tag tone="competitor">Competitor</Tag>}
      {asin && kind !== 'products' && (mine.has(asin) ? <Tag tone="own">Your product</Tag> : mine.size > 0 && <Tag tone="competitor">Other product</Tag>)}
      {product?.colour && <Colour name={product.colour} />}
      {product?.name && <span className="text-xs text-slate-500">{product.name}</span>}
    </span>
  )
}

export function TermTable({ kind, rows, campaign, tags, mine, onPick }: {
  kind: TermKind; rows: TermRow[]; campaign?: boolean; tags: Tags; mine: Set<string>; onPick?: (value: string) => void
}) {
  const { first, by } = KINDS[kind]
  return (
    <>
      <div className="overflow-x-auto">
        <table className="table">
          <thead><tr><th>{first}</th><th>{by}</th>{campaign && <th>Campaign</th>}<th>Clicks</th><th>Spend</th><th>Orders</th><th>Sales</th><th>ACOS</th></tr></thead>
          <tbody>
            {rows.slice(0, 100).map((r) => (
              <tr key={JSON.stringify([r.campaign, r.value, r.by])}>
                <td className="min-w-40 whitespace-normal wrap-anywhere">
                  {onPick ? <button type="button" className="cursor-pointer text-left font-medium text-brand hover:underline" onClick={() => onPick(r.value)}>{r.value}</button> : r.value}
                  {tagsOf(kind, r.value, tags, mine)}
                </td><td>{r.by}</td>
                {campaign && <td className="min-w-52 whitespace-normal wrap-anywhere">{r.campaign}</td>}
                <td>{count(r.clicks)}</td><td>{inr(r.spend)}</td><td>{count(r.orders)}</td><td>{inr(r.sales)}</td><td>{pct(acos(r.spend, r.sales))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 100 && <p className="mt-2 text-xs text-slate-500">Showing the 100 highest spends of {count(rows.length)}. Search to find others.</p>}
    </>
  )
}

/** Everything about one keyword, search term or ASIN: its totals and the campaigns it ran in. */
function TermDetail({ kind, value, rows, keywords, searchTerms, tags, mine, onBack }: {
  kind: TermKind; value: string; rows: TermRow[]; keywords: TermRow[]; searchTerms: TermRow[]; tags: Tags; mine: Set<string>; onBack: () => void
}) {
  const found = rows.filter((r) => r.value === value)
  const total = found.reduce((t, r) => (add(t, r), t), zero())
  const typed = kind === 'keywords' ? searchTerms.filter((r) => r.by === value) : []
  // Amazon's rows do not tie a keyword to a product, only to a campaign.
  const campaigns = new Set(found.map((r) => r.campaign))
  const shared = kind === 'products' ? new Set(rows.filter((r) => campaigns.has(r.campaign) && r.value !== value).map((r) => r.value)).size : 0
  return (
    <>
      <button type="button" className="btn mb-3" onClick={onBack}>← Back to {KINDS[kind].title.toLowerCase()}</button>
      <h2 className="mb-3 text-lg font-bold wrap-anywhere">{value}{tagsOf(kind, value, tags, mine)}</h2>
      <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[['Clicks', count(total.clicks)], ['Spend', inr(total.spend)], ['Cost per click', inr(total.clicks ? total.spend / total.clicks : null)],
          ['Orders', count(total.orders)], ['Sales', inr(total.sales)], ['ACOS', pct(acos(total.spend, total.sales))]].map(([label, v]) => (
          <div key={label} className="card">
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className="text-xl font-bold">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="card mb-4">
        <h3 className="card-title mb-2">Campaigns, last 14 days</h3>
        <TermTable kind={kind} rows={found} campaign tags={tags} mine={mine} />
      </div>
      {kind === 'keywords' && (
        <div className="card mb-4">
          <h3 className="card-title mb-2">What shoppers typed for this keyword</h3>
          {typed.length ? <TermTable kind="searchTerms" rows={typed} campaign tags={tags} mine={mine} />
            : <p className="text-sm text-slate-500">{searchTerms.length ? 'No search terms for this one.' : 'Get them on the Search terms tab.'}</p>}
        </div>
      )}
      {kind === 'products' && (
        <>
          <p className="mb-3 text-sm text-slate-600">
            The lists below are everything in the campaigns this product runs in. Their figures belong to the whole campaign
            {shared ? `, which also advertises ${count(shared)} other product(s).` : '.'}
          </p>
          {([['keywords', keywords], ['searchTerms', searchTerms]] as const).map(([k, all]) => {
            const mineToo = all.filter((r) => campaigns.has(r.campaign))
            return (
              <div key={k} className="card mb-4">
                <h3 className="card-title mb-2">{KINDS[k].title} ({count(mineToo.length)})</h3>
                {mineToo.length ? <TermTable kind={k} rows={mineToo} campaign tags={tags} mine={mine} />
                  : <p className="text-sm text-slate-500">{all.length ? 'None in these campaigns.' : `Get them on the ${KINDS[k].title} tab.`}</p>}
              </div>
            )
          })}
        </>
      )}
    </>
  )
}

/** One tab: get button, search box and table. */
export function TermsTab({ kind, terms, tags, mine }: { kind: TermKind; terms: ReturnType<typeof useTerms>; tags: Tags; mine: Set<string> }) {
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState('')
  const saved = terms.saved?.find((s) => s.kind === kind)
  const words = search.trim().toLowerCase()
  const rows = (saved?.rows ?? []).filter((r) => `${r.value}\n${r.by}\n${r.campaign}\n${tags.products.get(asinIn(r.value))?.name ?? ''}\n${tags.products.get(asinIn(r.value))?.colour ?? ''}`.toLowerCase().includes(words))
  const waiting = !!saved?.report_id
  const busy = waiting || terms.asking === kind
  // Amazon prepares one report at a time.
  const other = !waiting && !!terms.pending

  if (picked) return <TermDetail kind={kind} value={picked} rows={saved?.rows ?? []} tags={tags} mine={mine} onBack={() => setPicked('')}
    keywords={terms.saved?.find((s) => s.kind === 'keywords')?.rows ?? []}
    searchTerms={terms.saved?.find((s) => s.kind === 'searchTerms')?.rows ?? []} />

  return (
    <div className="card mb-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">
          {saved?.synced_at ? `Last 14 days, as of ${dateTime(saved.synced_at)}` : 'Not fetched from Amazon yet.'}
        </p>
        <button type="button" className="btn btn-primary" disabled={busy || other || !!terms.asking || terms.loading} onClick={() => terms.get(kind)}>
          {busy && <Spinner />}{waiting ? 'Amazon is preparing…' : 'Get from Amazon'}
        </button>
      </div>
      {other && <Notice>The other report is still being prepared. Try after it finishes.</Notice>}
      {waiting && <Notice>This takes a few minutes, sometimes more. You can leave this page and come back.</Notice>}
      {terms.error && <Notice kind="error">{terms.error}</Notice>}
      {saved?.last_error && <Notice kind="error">{saved.last_error}</Notice>}
      <input className="input mb-3 max-w-md" type="search" placeholder={kind === 'products' ? 'Search ASIN, SKU, name, colour or campaign' : `Search ${KINDS[kind].title.toLowerCase()}, ASIN or campaign`}
        aria-label={`Search ${KINDS[kind].title.toLowerCase()}`} value={search} onChange={(e) => setSearch(e.target.value)} />
      {rows.length ? <TermTable kind={kind} rows={rows} campaign tags={tags} mine={mine} onPick={(v) => { setPicked(v); window.scrollTo(0, 0) }} />
        : <p className="py-6 text-center text-sm text-slate-500">{words ? 'Nothing matches.' : 'Nothing to show yet.'}</p>}
    </div>
  )
}
