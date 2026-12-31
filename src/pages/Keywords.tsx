import { useState } from 'react'
import type { TermKind } from '../../supabase/functions/_shared/amazonReport.ts'
import { KINDS, TermsTab, TermTable, useTerms } from '../components/Terms.tsx'
import { Notice, PageHeader, RefreshButton, useLoad } from '../components/ui.tsx'
import Breakdown, { cells } from '../components/Breakdown.tsx'
import { Brands, Colours, Competitors, Setup, useTags } from '../components/Insights.tsx'
import { loadReport } from '../lib/data.ts'
import { acos, addDays, count, day, hourLabel, inr, pct, today } from '../lib/format.ts'
import { add, zero, type Totals } from '../lib/summary.ts'

type Row = Awaited<ReturnType<typeof loadReport>>[number]

function group<K>(rows: Row[], key: (r: Row) => K) {
  const out = new Map<K, Totals>()
  for (const r of rows) {
    const t = out.get(key(r)) ?? zero()
    add(t, r)
    out.set(key(r), t)
  }
  return [...out]
}

const TABS = {
  campaigns: 'Campaigns', keywords: 'Keywords', searchTerms: 'Search terms', products: 'Products',
  competitors: 'Competitors', brands: 'Brands', colours: 'Colours', setup: 'My lists',
}
type Tab = keyof typeof TABS

export default function Keywords() {
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState('')
  const [tab, setTab] = useState<Tab>('campaigns')
  const terms = useTerms()
  const lists = useTags()
  const rowsOf = (kind: TermKind) => terms.saved?.find((s) => s.kind === kind)?.rows ?? []
  // Your own ASINs: the ones Amazon showed ads for, and the ones in your list.
  const myAsins = new Set([...rowsOf('products').map((r) => r.value.toUpperCase()), ...lists.tags.products.keys()])
  const state = useLoad(async () => (await loadReport(addDays(today(), -13))).filter((r) => !r.is_sample))
  const rows = state.data ?? []
  const words = search.trim().toLowerCase()
  const list = group(rows, (r) => r.campaign_name)
    .filter(([name]) => name.toLowerCase().includes(words))
    .sort((a, b) => b[1].spend - a[1].spend)

  const mine = rows.filter((r) => r.campaign_name === picked)
  const total = mine.reduce((t, r) => (add(t, r), t), zero())
  const byDay = group(mine, (r) => r.date).sort((a, b) => b[0].localeCompare(a[0])).map(([d, t]): [string, Totals] => [day(d), t])
  const byHour = group(mine.filter((r) => r.hour != null), (r) => r.hour!).sort((a, b) => a[0] - b[0])
    .map(([h, t]): [string, Totals] => [hourLabel(h), t])

  return (
    <>
      <PageHeader title="Campaign analytics" subtitle="Campaigns, keywords, search terms, products, competitors, brands and colours of the last 14 days">
        <RefreshButton busy={state.refreshing} onClick={state.reload} />
      </PageHeader>
      {state.error && <Notice kind="error">{state.error}</Notice>}

      <div className="mb-3 flex flex-wrap gap-2">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} type="button" className={`btn ${tab === t ? 'btn-primary' : ''}`} aria-pressed={tab === t}
            onClick={() => { setTab(t); setPicked('') }}>{TABS[t]}</button>
        ))}
      </div>

      {lists.error && <Notice kind="error">{lists.error}</Notice>}

      {tab === 'keywords' || tab === 'searchTerms' || tab === 'products' ? <TermsTab key={tab} kind={tab} terms={terms} tags={lists.tags} mine={myAsins} />
        : tab === 'competitors' ? <Competitors keywords={rowsOf('keywords')} searchTerms={rowsOf('searchTerms')} mine={myAsins} />
        : tab === 'brands' ? <Brands searchTerms={rowsOf('searchTerms')} tags={lists.tags} />
        : tab === 'colours' ? <Colours products={rowsOf('products')} tags={lists.tags} />
        : tab === 'setup' ? (lists.saved ? <Setup saved={lists.saved} onSave={lists.save} /> : null)
        : picked ? (
        <>
          <button type="button" className="btn mb-3" onClick={() => setPicked('')}>← Back to search</button>
          <h2 className="mb-3 text-lg font-bold wrap-anywhere">{picked}</h2>
          <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[['Clicks', count(total.clicks)], ['Spend', inr(total.spend)], ['Orders', count(total.orders)],
              ['Sales', inr(total.sales)], ['ACOS', pct(acos(total.spend, total.sales))]].map(([label, value]) => (
              <div key={label} className="card">
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className="text-xl font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          {!mine.length && <Notice>No report data for this campaign in the last 14 days.</Notice>}
          {!!byDay.length && <Breakdown title="Day by day" first="Date" rows={byDay} />}
          {!!byHour.length && <Breakdown title="By hour of the day (14 days added together)" first="Hour" rows={byHour} />}
          {(['keywords', 'searchTerms', 'products'] as const).map((kind) => {
            const found = rowsOf(kind).filter((r) => r.campaign === picked)
            return (
              <div key={kind} className="card mb-4">
                <h3 className="card-title mb-2">{KINDS[kind].title} of this campaign</h3>
                {found.length ? <TermTable kind={kind} rows={found} tags={lists.tags} mine={myAsins} />
                  : <p className="text-sm text-slate-500">Nothing yet. Get them on the {KINDS[kind].title} tab.</p>}
              </div>
            )
          })}
        </>
      ) : (
        <div className="card mb-4">
          <input className="input mb-3 max-w-md" type="search" placeholder="Search by campaign name" aria-label="Search campaign"
            value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Campaign</th><th>Clicks</th><th>Spend</th><th>Orders</th><th>Sales</th><th>ACOS</th></tr></thead>
              <tbody>
                {list.map(([name, t]) => (
                  <tr key={name}>
                    <td className="min-w-52 whitespace-normal wrap-anywhere">
                      <button type="button" className="cursor-pointer text-left font-medium text-brand hover:underline" onClick={() => setPicked(name)}>{name}</button>
                    </td>
                    {cells(t)}
                  </tr>
                ))}
                {!list.length && <tr><td colSpan={6} className="py-8! text-center text-slate-500">
                  {state.loading ? 'Loading…' : words ? 'No campaign matches.' : 'No report data yet.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

    </>
  )
}
