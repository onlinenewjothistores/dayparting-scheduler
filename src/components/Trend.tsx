import { useState } from 'react'
import { day, inr } from '../lib/format.ts'

export interface Point { date: string; spend: number; sales: number }
const SERIES = [{ key: 'sales', label: 'Sales', color: '#2a78d6' }, { key: 'spend', label: 'Spend', color: '#eb6834' }] as const

/** Daily spend and sales on one rupee axis, with hover crosshair. */
export default function Trend({ points }: { points: Point[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...points.flatMap((p) => [p.spend, p.sales]))
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * 1000 : 500)
  const y = (v: number) => 190 - (v / max) * 180
  const at = points[hover ?? points.length - 1]
  // Indian short units: K (thousand), L (lakh), Cr (crore).
  const short = (v: number) => {
    const [size, unit] = v >= 1e7 ? [1e7, ' Cr'] : v >= 1e5 ? [1e5, ' L'] : v >= 1e3 ? [1e3, 'K'] : [1, '']
    return `₹${Number((v / size).toFixed(1))}${unit}`
  }
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <span className="text-slate-500">{day(at.date)}</span>
        {SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className="h-0.5 w-4" style={{ background: s.color }} />{s.label} <strong>{inr(at[s.key])}</strong>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <div className="flex h-48 flex-col justify-between text-right text-xs text-slate-400">
          <span>{short(max)}</span><span>{short(max / 2)}</span><span>₹0</span>
        </div>
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" className="h-48 min-w-0 flex-1 touch-none"
          role="img" aria-label="Daily sales and spend"
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            setHover(Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - box.left) / box.width) * (points.length - 1)))))
          }}>
          {[10, 100, 190].map((g) => <line key={g} x1="0" x2="1000" y1={g} y2={g} stroke="#e2e8f0" vectorEffect="non-scaling-stroke" />)}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1="0" y2="200" stroke="#94a3b8" vectorEffect="non-scaling-stroke" />}
          {SERIES.map((s) => (
            <polyline key={s.key} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke"
              points={points.map((p, i) => `${x(i)},${y(p[s.key])}`).join(' ')} />
          ))}
        </svg>
      </div>
      <div className="mt-1 flex justify-between pl-10 text-xs text-slate-400"><span>{day(points[0].date)}</span><span>{day(points[points.length - 1].date)}</span></div>
    </div>
  )
}
