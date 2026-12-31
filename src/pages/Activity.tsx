import { useState } from 'react'
import { Notice, PageHeader, RefreshButton, Skeleton, useLoad } from '../components/ui.tsx'
import { dateTime, inr } from '../lib/format.ts'
import { detail, groupHistory, type Entry, type Group } from '../lib/history.ts'
import { supabase } from '../lib/supabase.ts'

const PAGE = 200
const FILTERS = [['', 'All'], ['success', 'Done'], ['failed', 'Failed']] as const

function Change({ e }: { e: Entry }) {
  if (e.old_bid === null || e.new_bid === null || Number(e.old_bid) === Number(e.new_bid)) return <span className="text-slate-400">—</span>
  const percent = Math.round(((e.new_bid - e.old_bid) / e.old_bid) * 100)
  return <span className={`badge ${percent > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{percent > 0 ? '▲ +' : '▼ '}{percent}%</span>
}

function Item({ g }: { g: Group }) {
  return (
    <li>
      <details open={g.failed} className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-[#f7fafa] sm:px-5">
          <span aria-hidden className="text-slate-400 transition-transform group-open:rotate-90">▸</span>
          <span className="w-40 shrink-0 text-xs text-slate-500">{dateTime(g.at)}</span>
          <span className="badge bg-[#c40000] text-white">LIVE</span>
          <span className="min-w-0 flex-1 basis-60">
            <span className="block font-bold">{g.title}</span>
            <span className="block text-xs text-slate-500 wrap-anywhere">{g.campaign}</span>
          </span>
          <span className={`badge ${g.failed ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'}`}>{g.failed ? 'Failed' : 'Done'}</span>
        </summary>
        <div className="overflow-x-auto border-t border-[#e7e7e7] bg-[#fafafa] px-4 pb-3 sm:px-5">
          <table className="table">
            <thead><tr><th>Item</th><th className="text-right">Old bid</th><th className="text-right">New bid</th><th className="text-right">Change</th></tr></thead>
            <tbody>
              {g.rows.map((e) => (
                <tr key={e.id}>
                  <td className="min-w-44 whitespace-normal wrap-anywhere">
                    {detail(e)}{e.attempts > 1 ? ` (${e.attempts} attempts)` : ''}
                    {e.error && <span className="block text-red-700">{e.error}</span>}
                  </td>
                  <td className="text-right text-slate-500">{inr(e.old_bid)}</td>
                  <td className="text-right font-bold">{inr(e.new_bid)}</td>
                  <td className="text-right"><Change e={e} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </li>
  )
}

export default function Activity() {
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('')
  const [find, setFind] = useState('')
  const log = useLoad(async () => {
    // Only real Amazon changes are shown. Older practice records stay in the database.
    let q = supabase.from('activity_log').select('*', { count: 'exact' }).neq('status', 'simulated')
    if (status) q = q.eq('status', status)
    const { data, error, count } = await q.order('id', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) throw new Error(error.message)
    return { rows: data as Entry[], count: count ?? 0 }
  }, [page, status])
  const pages = Math.max(1, Math.ceil((log.data?.count ?? 0) / PAGE))
  const word = find.trim().toLowerCase()
  const groups = groupHistory((log.data?.rows ?? []).filter((e) => !word || `${e.campaign_name} ${e.note}`.toLowerCase().includes(word)))

  return (
    <>
      <PageHeader title="History" subtitle="Real changes on Amazon. Press a line to see each bid.">
        <RefreshButton busy={log.refreshing} onClick={log.reload} />
      </PageHeader>
      {log.error && <Notice kind="error">{log.error}</Notice>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {FILTERS.map(([value, label]) => (
          <button key={label} type="button" aria-pressed={status === value} onClick={() => { setStatus(value); setPage(0) }}
            className={`btn py-1.5 ${status === value ? 'border-brand! bg-[#edfdff]! font-bold text-brand' : ''}`}>{label}</button>
        ))}
        <input type="search" className="input min-w-48 flex-1" placeholder="Search campaign or product" aria-label="Search history"
          value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      {log.loading ? <Skeleton label="Loading history…" /> : !groups.length ? (
        <div className="card text-center text-sm text-slate-500">{word || status ? 'Nothing matches.' : 'No activity yet.'}</div>
      ) : (
        <ul className={`card divide-y divide-[#e7e7e7] p-0! transition-opacity ${log.refreshing ? 'opacity-50' : ''}`}>
          {groups.map((g) => <Item key={g.key} g={g} />)}
        </ul>
      )}
      {pages > 1 && (
        <div className="mt-3 flex items-center gap-2 text-sm">
          <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button>
          <span>Page {page + 1} of {pages}</span>
          <button className="btn" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Older</button>
        </div>
      )}
    </>
  )
}
