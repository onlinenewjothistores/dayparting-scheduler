import type { ReactNode } from 'react'
import { acos, count, inr, pct } from '../lib/format.ts'
import type { Totals } from '../lib/summary.ts'

export const cells = (t: Totals) => (
  <><td>{count(t.impressions)}</td><td>{count(t.clicks)}</td><td>{inr(t.spend)}</td><td>{count(t.orders)}</td><td>{inr(t.sales)}</td><td>{pct(acos(t.spend, t.sales))}</td></>
)

export default function Breakdown({ title, first, rows, label, empty, note }: {
  title: string; first: string; rows: [string, Totals][]; label?: (name: string) => ReactNode; empty?: string; note?: string
}) {
  return (
    <div className="card mb-4">
      <h3 className="card-title mb-2">{title}</h3>
      {note && <p className="mb-2 text-sm text-slate-600">{note}</p>}
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>{first}</th><th>Impressions</th><th>Clicks</th><th>Spend</th><th>Orders</th><th>Ad sales</th><th>ACOS</th></tr></thead>
            <tbody>{rows.slice(0, 100).map(([name, t]) => <tr key={name}><td>{label ? label(name) : name}</td>{cells(t)}</tr>)}</tbody>
          </table>
        </div>
      ) : <p className="text-sm text-slate-500">{empty ?? 'Nothing to show yet.'}</p>}
    </div>
  )
}
