import { useState } from 'react'
import { evaluate, istNow, type Evaluation, type ScheduleRules } from '../../supabase/functions/_shared/engine.ts'
import { hourLabel, inr, timeLabel } from '../lib/format.ts'

// Colour is backed by a text legend, tooltip and table, never used alone.
const STYLE = {
  increase: { bg: '#2a78d6', label: 'Increase' },
  none: { bg: '#cbd5e1', label: 'Base bid' },
  decrease: { bg: '#eb6834', label: 'Decrease' },
  off: { bg: 'repeating-linear-gradient(45deg,#334155 0 3px,#64748b 3px 6px)', label: 'Off' },
} as const

const kind = (e: Evaluation, base: number) =>
  e.off ? 'off' : e.bid > base ? 'increase' : e.bid < base ? 'decrease' : 'none'

/** 96 quarter-hour cells for today's weekday. */
export default function BidBar({ rules }: { rules: ScheduleRules }) {
  const now = istNow()
  const [hover, setHover] = useState<number | null>(null)
  const at = (minutes: number) => evaluate(rules, { ...now, minutes })
  const cells = Array.from({ length: 96 }, (_, i) => at(i * 15))
  const nowAt = (now.minutes / 1440) * 100
  const describe = (minutes: number) => {
    const e = at(minutes)
    const t = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    return `${timeLabel(t)}: ${e.off ? 'Campaign off' : e.daySelected ? `bid ${inr(e.bid)}` : 'day not selected, original bid and budget'}`
  }

  return (
    <div>
      <p className="mb-2 min-h-5 text-sm text-slate-600" aria-live="polite">
        {hover === null ? `Now, ${describe(now.minutes)}` : describe(hover)}
      </p>
      <div className="relative">
        <div className="flex h-10 overflow-hidden rounded-md" onMouseLeave={() => setHover(null)}>
          {cells.map((e, i) => (
            <div key={i} className="h-full flex-1" style={{ background: STYLE[kind(e, rules.base_bid)].bg }}
              title={describe(i * 15)} onMouseEnter={() => setHover(i * 15)} onClick={() => setHover(i * 15)} />
          ))}
        </div>
        <div className="pointer-events-none absolute -top-1 -bottom-1 w-0.5 bg-navy-900" style={{ left: `${nowAt}%` }} />
      </div>
      <div className="mt-1 grid grid-cols-4 text-xs text-slate-500">
        {[0, 6, 12, 18].map((h) => <span key={h}>{hourLabel(h)}</span>)}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {Object.entries(STYLE).map(([k, s]) => (
          <li key={k} className="flex items-center gap-1.5">
            <span className="inline-block size-3 rounded-sm" style={{ background: s.bg }} />{s.label}
          </li>
        ))}
      </ul>
    </div>
  )
}
