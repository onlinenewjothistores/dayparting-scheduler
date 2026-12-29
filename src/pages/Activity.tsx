import { useState } from 'react'
import { Notice, PageHeader, useLoad } from '../components/ui.tsx'
import { dateTime, inr } from '../lib/format.ts'
import { supabase } from '../lib/supabase.ts'

const PAGE = 50
const BADGE = { simulated: 'bg-blue-100 text-blue-800', success: 'bg-emerald-100 text-emerald-800', failed: 'bg-red-100 text-red-800' }
interface Entry {
  id: number; created_at: string; campaign_name: string; old_bid: number | null; new_bid: number | null
  note: string; status: keyof typeof BADGE; error: string | null; attempts: number
}

export default function Activity() {
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('')
  const log = useLoad(async () => {
    let q = supabase.from('activity_log').select('*', { count: 'exact' })
    if (status) q = q.eq('status', status)
    const { data, error, count } = await q.order('id', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) throw new Error(error.message)
    return { rows: data as Entry[], count: count ?? 0 }
  }, [page, status])
  const pages = Math.max(1, Math.ceil((log.data?.count ?? 0) / PAGE))

  return (
    <>
      <PageHeader title="History" subtitle="Changes made by you and by the scheduler">
        <select className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }} aria-label="Status">
          <option value="">All statuses</option><option value="simulated">Simulated</option><option value="success">Success</option><option value="failed">Failed</option>
        </select>
        <button className="btn" onClick={log.reload}>Refresh</button>
      </PageHeader>
      {log.error && <Notice kind="error">{log.error}</Notice>}
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Time (IST)</th><th>Campaign</th><th>Old bid</th><th>New bid</th><th>Status</th><th>Details</th><th>Error</th></tr></thead>
          <tbody>
            {log.data?.rows.map((r) => (
              <tr key={r.id}>
                <td>{dateTime(r.created_at)}</td><td>{r.campaign_name}</td><td>{inr(r.old_bid)}</td><td>{inr(r.new_bid)}</td>
                <td><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[r.status]}`}>{r.status}</span></td>
                <td>{r.note}{r.attempts > 1 ? ` (${r.attempts} attempts)` : ''}</td>
                <td className="max-w-xs whitespace-normal text-red-700">{r.error ?? ''}</td>
              </tr>
            ))}
            {!log.data?.rows.length && <tr><td colSpan={7} className="text-slate-500">{log.loading ? 'Loading…' : 'No activity yet.'}</td></tr>}
          </tbody>
        </table>
        {pages > 1 && (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button>
            <span>Page {page + 1} of {pages}</span>
            <button className="btn" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Older</button>
          </div>
        )}
      </div>
    </>
  )
}
