import { useEffect } from 'react'
import type { Campaign, Schedule } from '../lib/data.ts'
import { day, inr, today } from '../lib/format.ts'
import LivePanel, { loadLive } from './LivePanel.tsx'
import { useLoad } from './ui.tsx'

const STYLE: Record<string, string> = {
  Running: 'bg-green-100 text-green-800', Upcoming: 'bg-[#edfdff] text-brand', Ending: 'bg-amber-100 text-amber-800',
  Stopping: 'bg-amber-100 text-amber-800', Stopped: 'bg-slate-200 text-slate-700', Ended: 'bg-slate-200 text-slate-700',
}

function labelOf(s: Schedule) {
  if (s.state !== 'active') return s.state === 'stopping' ? 'Stopping' : s.state === 'stopped' ? 'Stopped' : 'Ended'
  return s.start_date > today() ? 'Upcoming' : s.end_date < today() ? 'Ending' : 'Running'
}

/** Every saved schedule, running ones first. */
export default function ScheduleList({ schedules, campaigns, statusOf, busy, onOpen, onDelete, onChanged }: {
  schedules: Schedule[]; campaigns: Campaign[]; statusOf: (name: string) => string; busy: boolean
  onOpen: (s: Schedule) => void; onDelete: (s: Schedule) => void; onChanged: () => void
}) {
  const live = useLoad(loadLive)
  useEffect(() => {
    window.addEventListener('live-changed', live.reload)
    return () => window.removeEventListener('live-changed', live.reload)
  }, [])
  const liveId = live.data?.campaign_id
  const name = (id: string) => campaigns.find((c) => c.id === id)?.name ?? 'Campaign'
  const order = ['Running', 'Ending', 'Stopping', 'Upcoming', 'Stopped', 'Ended']
  const rows = [...schedules].sort((a, b) => order.indexOf(labelOf(a)) - order.indexOf(labelOf(b)) || a.start_date.localeCompare(b.start_date))

  return (
    <div className="space-y-4">
      {liveId && <LivePanel campaignId="" campaignName="" running={false} nameOf={name} onChanged={onChanged} />}
      {!rows.length ? (
        <div className="card text-sm text-slate-600">No schedules yet. Press <strong>New schedule</strong> to create one.</div>
      ) : (
        <ul className="space-y-3">
          {rows.map((s) => {
            const label = labelOf(s)
            const title = name(s.campaign_id)
            const status = statusOf(title)
            const isLive = liveId === s.campaign_id && (label === 'Running' || label === 'Stopping')
            return (
              <li key={s.id} className="card flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-bold wrap-anywhere">{title}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
                    <span className={`badge ${STYLE[label]}`}>{label}</span>
                    {isLive ? <span className="badge bg-[#c40000] text-white">LIVE</span> : <span className="badge bg-slate-100 text-slate-600">Practice</span>}
                    <span>{day(s.start_date)} – {day(s.end_date)}</span>
                    {status && <span>· On Amazon: <strong>{status}</strong></span>}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">
                    {s.auto_off ? `Off ${s.off_time}–${s.on_time}` : 'Never turns off'} · {s.slots.length} bid slot(s) · Maximum {inr(s.max_bid)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn" aria-label={`Edit schedule of ${title} ${s.start_date}`} onClick={() => onOpen(s)}>
                    {label === 'Running' && !liveId ? 'Edit or go live' : 'Edit'}
                  </button>
                  {(label === 'Upcoming' || label === 'Stopped' || label === 'Ended') &&
                    <button type="button" className="btn btn-danger" disabled={busy} aria-label={`Delete schedule of ${title} ${s.start_date}`} onClick={() => onDelete(s)}>Delete</button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
