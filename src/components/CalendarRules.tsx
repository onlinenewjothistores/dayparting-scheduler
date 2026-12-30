import type { Calendar, DateRule } from '../../supabase/functions/_shared/engine.ts'
import { today } from '../lib/format.ts'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ALL = MONTHS.map((_, i) => i + 1)

/** Which months, days of the month and special dates the schedule runs on. */
export default function CalendarRules({ value, onChange }: { value: Calendar; onChange: (c: Calendar) => void }) {
  const months = value.months ?? ALL
  const dates = value.dates ?? []
  const set = (patch: Calendar) => onChange({ ...value, ...patch })
  const setDate = (i: number, patch: Partial<DateRule>) => set({ dates: dates.map((d, j) => (j === i ? { ...d, ...patch } : d)) })
  const dayOfMonth = (label: string, key: 'day_from' | 'day_to', fallback: number) => (
    <label><span className="label">{label}</span>
      <select className="input" value={value[key] ?? fallback} onChange={(e) => set({ [key]: Number(e.target.value) })}>
        {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
      </select></label>
  )

  return (
    <section className="card">
      <h2 className="card-title">Months and dates</h2>
      <p className="mb-3 text-xs text-slate-500">Outside the chosen months and days, the campaign is turned off. A special date wins over them.</p>
      <p className="label">Months</p>
      <div className="flex flex-wrap gap-1">
        {MONTHS.map((name, i) => {
          const on = months.includes(i + 1)
          return <button key={name} type="button" aria-pressed={on} className={`btn px-2 ${on ? 'border-brand! bg-[#edfdff]! font-bold text-brand' : ''}`}
            onClick={() => set({ months: on ? months.filter((m) => m !== i + 1) : [...months, i + 1].sort((a, b) => a - b) })}>{name}</button>
        })}
      </div>
      <div className="mt-3 grid max-w-sm grid-cols-2 gap-3">
        {dayOfMonth('Run from day', 'day_from', 1)}
        {dayOfMonth('To day', 'day_to', 31)}
      </div>

      <p className="label mt-4">Special dates</p>
      <div className="space-y-3">
        {dates.map((d, i) => (
          <div key={i} className="grid grid-cols-2 items-end gap-2 border-b border-slate-100 pb-3 sm:grid-cols-[1fr_1fr_1.4fr_1fr_1fr_auto]">
            <label><span className="label">From date</span><input className="input" type="date" required value={d.from}
              onChange={(e) => setDate(i, { from: e.target.value, to: d.to < e.target.value ? e.target.value : d.to })} /></label>
            <label><span className="label">To date</span><input className="input" type="date" required min={d.from} value={d.to}
              onChange={(e) => setDate(i, { to: e.target.value })} /></label>
            <label><span className="label">On these dates</span>
              <select className="input" value={d.off ? 'off' : 'on'} onChange={(e) => setDate(i, e.target.value === 'off'
                ? { off: true, on_time: undefined, off_time: undefined }
                : { off: false, on_time: '09:00', off_time: '23:00' })}>
                <option value="off">Campaign off</option><option value="on">On only between</option>
              </select></label>
            <label><span className="label">On at</span><input className="input" type="time" disabled={d.off} value={d.on_time ?? ''} onChange={(e) => setDate(i, { on_time: e.target.value })} /></label>
            <label><span className="label">Off at</span><input className="input" type="time" disabled={d.off} value={d.off_time ?? ''} onChange={(e) => setDate(i, { off_time: e.target.value })} /></label>
            <button type="button" className="btn btn-danger" onClick={() => set({ dates: dates.filter((_, j) => j !== i) })}>Remove</button>
          </div>
        ))}
      </div>
      <button type="button" className="btn mt-3" onClick={() => set({ dates: [...dates, { from: today(), to: today(), off: true }] })}>Add date</button>
    </section>
  )
}
