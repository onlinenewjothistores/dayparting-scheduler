import { useState } from 'react'
import type { TermKind } from '../../supabase/functions/_shared/amazonReport.ts'
import { fetchedOn, KINDS, TermsTab, TermTable, useTerms } from '../components/Terms.tsx'
import { onDate, PERIODS, periodText, type Period } from '../lib/period.ts'
import { Notice, PageHeader, RefreshButton, useLoad } from '../components/ui.tsx'
import Compare from '../components/Compare.tsx'
import CampaignTotals from '../components/CampaignTotals.tsx'
import { ProductTacos, UploadSales, useSales } from '../components/Tacos.tsx'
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
  competitors: 'Competitors', brands: 'Brands', compare: 'Compare', colours: 'Colours', setup: 'My lists',
}
type Tab = keyof typeof TABS

export default function Keywords() {
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState('')
  const [tab, setTab] = useState<Tab>('campaigns')
  const terms = useTerms()
  const lists = useTags()
  const sales = useSales()
  const rowsOf = (kind: TermKind) => terms.saved?.find((s) => s.kind === kind)?.rows ?? []
  const [period, setPeriod] = useState<Period>('all')
  const date = period === 'today' ? today() : addDays(today(), -1)
  // Every tab shows the chosen period. One campaign's own page has its day-by-day table instead.
  const view = period === 'all' ? terms : { ...terms, saved: terms.saved?.map((s) => ({ ...s, full: s.rows, rows: onDate(s.rows, date) })) }
  const shown = (kind: TermKind) => view.saved?.find((s) => s.kind === kind)?.rows ?? []
  // An empty table for one day does not mean nothing was fetched.
  const none = period === 'all' ? undefined : 'Nothing to show for this day. Choose 14 days, or see the line above.'
  // Your own ASINs: the ones Amazon showed ads for, and the ones in your list.
  const myAsins = new Set([...rowsOf('products').map((r) => r.value.toUpperCase()), ...lists.tags.products.keys()])
  const state = useLoad(async () => (await loadReport(addDays(today(), -13))).filter((r) => !r.is_sample))
  const rows = state.data ?? []
  const words = search.trim().toLowerCase()
  const chosen = period === 'all' ? rows : rows.filter((r) => r.date === date)
  const list = group(chosen, (r) => r.campaign_name)
    .filter(([name]) => name.toLowerCase().includes(words))
    .sort((a, b) => b[1].spend - a[1].spend)

  const mine = rows.filter((r) => r.campaign_name === picked)
  const total = mine.reduce((t, r) => (add(t, r), t), zero())
  const byDay = group(mine, (r) => r.date).sort((a, b) => b[0].localeCompare(a[0])).map(([d, t]): [string, Totals] => [day(d), t])
  const byHour = group(mine.filter((r) => r.hour != null), (r) => r.hour!).sort((a, b) => a[0] - b[0])
    .map(([h, t]): [string, Totals] => [hourLabel(h), t])

  // TACOS is for the uploaded dates, so a single day shows a dash.
  const whole = period === 'all'

  return (
    <ProductTacos.Provider value={whole ? sales.products : new Map()}>
      <PageHeader title="Campaign analytics" subtitle="Campaigns, keywords, search terms, products, competitors, brands and colours">
        <RefreshButton busy={state.refreshing} onClick={state.reload} />
      </PageHeader>
      {state.error && <Notice kind="error">{state.error}</Notice>}

      <div className="mb-3 flex flex-wrap border-b border-[#d5d9d9]">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} type="button" aria-pressed={tab === t}
            className={`shrink-0 cursor-pointer border-b-[3px] px-3.5 py-2 text-sm whitespace-nowrap ${tab === t ? 'border-accent font-bold' : 'border-transparent text-slate-600 hover:text-[#0f1111]'}`}
            onClick={() => { setTab(t); setPicked('') }}>{TABS[t]}</button>
        ))}
      </div>

      {lists.error && <Notice kind="error">{lists.error}</Notice>}

      {!(tab === 'campaigns' && picked) && tab !== 'setup' && tab !== 'compare' && (
        <div className="mb-3 flex w-fit rounded-lg border border-[#d5d9d9] bg-white p-0.5" role="group" aria-label="Days shown">
          {(Object.keys(PERIODS) as Period[]).map((p) => (
            <button key={p} type="button" className={`cursor-pointer rounded-md px-3.5 py-1 text-sm ${period === p ? 'bg-navy-900 font-bold text-white' : 'text-slate-600 hover:bg-[#f7fafa]'}`}
              aria-pressed={period === p} onClick={() => setPeriod(p)}>{PERIODS[p]}</button>
          ))}
        </div>
      )}
      {(tab === 'competitors' ? ['keywords', 'searchTerms'] as const : tab === 'brands' ? ['searchTerms'] as const : tab === 'colours' ? ['products'] as const : []).map((kind) => (
        <p key={kind} className="mb-2 text-sm text-slate-600">
          {KINDS[kind].title}: {periodText(period, today(), fetchedOn(terms.saved?.find((s) => s.kind === kind)), rowsOf(kind))}
        </p>
      ))}

      {((tab === 'campaigns' && !picked) || tab === 'products') && (
        <UploadSales sales={sales} products={rowsOf('products')} fetched={fetchedOn(terms.saved?.find((s) => s.kind === 'products'))} />
      )}

      {tab === 'keywords' || tab === 'searchTerms' || tab === 'products' ? <TermsTab key={tab} kind={tab} terms={view} tags={lists.tags} mine={myAsins} period={period} />
        : tab === 'competitors' ? <Competitors keywords={shown('keywords')} searchTerms={shown('searchTerms')} mine={myAsins} none={none} />
        : tab === 'brands' ? <Brands searchTerms={shown('searchTerms')} tags={lists.tags} none={none} />
        : tab === 'compare' ? <Compare rows={rowsOf('searchTerms')} tags={lists.tags} mine={myAsins}
            fetched={fetchedOn(terms.saved?.find((s) => s.kind === 'searchTerms'))} />
        : tab === 'colours' ? <Colours products={shown('products')} tags={lists.tags} none={none} />
        : tab === 'setup' ? (lists.saved ? <Setup saved={lists.saved} onSave={lists.save} /> : null)
        : picked ? (
        <>
          <button type="button" className="btn mb-3" onClick={() => setPicked('')}>← Back to search</button>
          <h2 className="mb-3 text-lg font-bold wrap-anywhere">{picked}</h2>
          <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[['Impressions', count(total.impressions)], ['Clicks', count(total.clicks)], ['Spend', inr(total.spend)], ['Orders', count(total.orders)],
              ['Ad sales', inr(total.sales)], ['ACOS', pct(acos(total.spend, total.sales))]].map(([label, value]) => (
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
          <CampaignTotals rows={chosen} all={rows} period={period} date={date} tacos={whole ? sales.store : '—'} />
          <input className="input mb-3 max-w-md" type="search" placeholder="Search by campaign name" aria-label="Search campaign"
            value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Campaign</th><th>Impressions</th><th>Clicks</th><th>Ad spend</th><th>Orders</th><th>Ad sales</th><th>ACOS</th><th title="This campaign's ad spend as a share of all your sales">TACOS share</th></tr></thead>
              <tbody>
                {list.map(([name, t]) => (
                  <tr key={name}>
                    <td className="min-w-52 whitespace-normal wrap-anywhere">
                      <button type="button" className="cursor-pointer text-left font-medium text-brand hover:underline" onClick={() => setPicked(name)}>{name}</button>
                    </td>
                    {cells(t)}
                    <td>{whole ? sales.share(name) : '—'}</td>
                  </tr>
                ))}
                {!list.length && <tr><td colSpan={8} className="py-8! text-center text-slate-500">
                  {state.loading ? 'Loading…' : words ? 'No campaign matches.' : period === 'all' ? 'No report data yet.' : 'Nothing for this day yet.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

    </ProductTacos.Provider>
  )
}
