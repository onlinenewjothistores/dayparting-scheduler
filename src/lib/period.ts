// "14 days", "Yesterday" or "Today" for the keyword, search term and product figures.
import type { TermRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { addDays, day } from './format.ts'

export type Period = 'all' | 'yesterday' | 'today'
export const PERIODS: Record<Period, string> = { all: '14 days', yesterday: 'Yesterday', today: 'Today' }

/** The figures of one date only. A row with nothing on that date is left out. */
export function onDate(rows: TermRow[], date: string): TermRow[] {
  return rows.flatMap((r) => (r.days?.[date] ? [{ ...r, ...r.days[date] }] : []))
    .sort((a, b) => b.spend - a.spend || b.clicks - a.clicks)
}

/** Which dates are on screen, in words. `fetched` is the India date the figures were asked from Amazon. */
export function periodText(period: Period, today: string, fetched: string, rows: TermRow[]): string {
  if (!fetched) return 'Not fetched from Amazon yet.'
  const asOf = `Fetched ${day(fetched)}.`
  if (period === 'all') return `${day(addDays(fetched, -13))} – ${day(fetched)}. ${asOf}`
  const date = period === 'today' ? today : addDays(today, -1)
  const name = `${PERIODS[period]}, ${day(date)}.`
  if (fetched < date) return `${name} Not fetched yet: press Get from Amazon. ${asOf}`
  if (rows.length && !rows.some((r) => r.days)) return `${name} Press Get from Amazon once to see single days. ${asOf}`
  return `${name} ${asOf}${period === 'today' ? ' Today is not complete, and Amazon can be a few hours late.' : ''}`
}
