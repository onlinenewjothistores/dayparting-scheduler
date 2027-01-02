import { useState } from 'react'
import type { TermRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { lines, verdict, type Line } from '../lib/compare.ts'
import { acos, addDays, count, day, inr, pct, today } from '../lib/format.ts'
import type { Totals } from '../lib/summary.ts'
import { asinIn, brandIn, type Tags } from '../lib/tags.ts'
import Tag from './Tag.tsx'
import { Notice } from './ui.tsx'

/** `fetched` is the India date the search terms were asked from Amazon. */
export default function Compare({ rows, tags, mine, fetched }: { rows: TermRow[]; tags: Tags; mine: Set<string>; fetched: string }) {
  const [picked, setPicked] = useState<{ title: string; match: (r: TermRow) => boolean }>()
  const now = today()
  const before = addDays(now, -1)
  const single = rows.some((r) => r.days)
  // A date Amazon was not asked about shows a dash, never a zero.
  const has = (date: string) => single && fetched >= date

  const own = (r: TermRow) => !!brandIn(r.value, tags.own)
  const other = (r: TermRow) => (own(r) ? '' : brandIn(r.value, tags.competitors))
  const yours = lines(rows, (r) => (own(r) ? 'Your brand' : ''), now, before)
  const allOthers = lines(rows, (r) => (other(r) ? 'All competitors together' : ''), now, before)
  const brands = lines(rows, other, now, before)
  const asins = lines(rows, (r) => { const a = asinIn(r.value); return a && !mine.has(a) ? a : '' }, now, before)

  const cells = (t: Totals, date: string) => has(date)
    ? <><td className="border-l border-[#e7e7e7]">{count(t.impressions)}</td><td>{count(t.clicks)}</td><td>{count(t.orders)}</td></>
    : <><td className="border-l border-[#e7e7e7] text-slate-400">—</td><td className="text-slate-400">—</td><td className="text-slate-400">—</td></>

  function table(first: string, list: Line[], match: (name: string) => (r: TermRow) => boolean, compareWith?: Totals) {
    return (
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr><th /><th colSpan={3} className="border-l">Today</th><th colSpan={3} className="border-l">Yesterday</th><th colSpan={6} className="border-l">14 days</th></tr>
            <tr><th>{first}</th><th className="border-l">Impressions</th><th>Clicks</th><th>Orders</th><th className="border-l">Impressions</th><th>Clicks</th><th>Orders</th>
              <th className="border-l">Impressions</th><th>Clicks</th><th>Orders</th><th>Spend</th><th>ACOS</th><th>Result</th></tr>
          </thead>
          <tbody>
            {list.slice(0, 50).map((l) => {
              const v = verdict(l.all, l.name === 'Your brand' ? undefined : compareWith)
              return (
                <tr key={l.name} className={l.name === 'Your brand' ? 'bg-blue-50' : ''}>
                  <td className="min-w-40 whitespace-normal wrap-anywhere">
                    <button type="button" className="cursor-pointer text-left font-medium text-brand hover:underline"
                      onClick={() => { setPicked({ title: l.name, match: match(l.name) }); window.scrollTo(0, 0) }}>{l.name}</button>
                    {l.name === 'Your brand' && <span className="ml-2"><Tag tone="own">Yours</Tag></span>}
                  </td>
                  {cells(l.today, now)}{cells(l.yesterday, before)}
                  <td className="border-l border-[#e7e7e7]">{count(l.all.impressions)}</td><td>{count(l.all.clicks)}</td><td>{count(l.all.orders)}</td>
                  <td>{inr(l.all.spend)}</td><td>{pct(acos(l.all.spend, l.all.sales))}</td>
                  <td className={`min-w-44 whitespace-normal ${v.bad ? 'font-bold text-[#c40000]' : 'text-slate-600'}`}>{v.text}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  const note = !rows.length ? 'Get the Search terms tab first.'
    : !single ? 'Today and Yesterday show a dash until you press Get from Amazon on the Search terms tab once.'
    : fetched < now ? `These figures were fetched on ${day(fetched)}. For today, press Get from Amazon on the Search terms tab.` : ''

  if (picked) {
    const terms = lines(rows.filter(picked.match), (r) => r.value, now, before)
    return (
      <>
        <button type="button" className="btn mb-3" onClick={() => setPicked(undefined)}>← Back to compare</button>
        <div className="card mb-4">
          <h3 className="card-title mb-2">Search terms of {picked.title} ({count(terms.length)})</h3>
          {table('What shoppers typed', terms, (name) => (r) => r.value === name)}
        </div>
      </>
    )
  }

  return (
    <>
      <p className="mb-3 text-sm text-slate-600">
        These are <strong>your ads'</strong> clicks and orders when shoppers searched each brand. Amazon does not show what competitors sell.
        Today is not complete, and Amazon can be a few hours late.
      </p>
      {note && <Notice kind="warn">{note}</Notice>}
      {!tags.competitors.length && <Notice kind="warn">Add competitor brand names in My lists first.</Notice>}
      <div className="card mb-4">
        <h3 className="card-title mb-2">You against competitor brands</h3>
        {yours.length + brands.length ? table('Brand words typed', [...yours, ...allOthers, ...brands], (name) =>
          name === 'Your brand' ? own : name === 'All competitors together' ? (r) => !!other(r) : (r) => other(r) === name, yours[0]?.all)
          : <p className="text-sm text-slate-500">No search term holds one of your listed brand names.</p>}
      </div>
      <div className="card mb-4">
        <h3 className="card-title mb-2">Other ASINs your ads showed on ({count(asins.length)})</h3>
        {asins.length ? table('ASIN', asins, (name) => (r) => asinIn(r.value) === name)
          : <p className="text-sm text-slate-500">None found.</p>}
        {asins.length > 50 && <p className="mt-2 text-xs text-slate-500">Showing the 50 highest spends.</p>}
      </div>
    </>
  )
}
