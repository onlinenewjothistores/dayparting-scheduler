// Your ads on your brand words against your ads on competitor words: today, yesterday and 14 days side by side.
import type { TermRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { acos } from './format.ts'
import { add, zero, type Totals } from './summary.ts'

export interface Line { name: string; all: Totals; today: Totals; yesterday: Totals }

/** Rows added up under a name; rows with an empty name are left out. Highest spend first. */
export function lines(rows: TermRow[], key: (r: TermRow) => string, today: string, yesterday: string): Line[] {
  const out = new Map<string, Line>()
  for (const r of rows) {
    const name = key(r)
    if (!name) continue
    const line = out.get(name) ?? { name, all: zero(), today: zero(), yesterday: zero() }
    add(line.all, r)
    if (r.days?.[today]) add(line.today, r.days[today])
    if (r.days?.[yesterday]) add(line.yesterday, r.days[yesterday])
    out.set(name, line)
  }
  return [...out.values()].sort((a, b) => b.all.spend - a.all.spend)
}

/** A short plain result for the 14 days, against your own brand when there is something to compare with. */
export function verdict(t: Totals, mine?: Totals): { text: string; bad: boolean } {
  const cost = acos(t.spend, t.sales)
  if (cost === null) return t.spend > 0 ? { text: 'Money spent, no orders', bad: true } : { text: 'Nothing spent', bad: false }
  const own = mine ? acos(mine.spend, mine.sales) : null
  if (own === null) return { text: `ACOS ${cost.toFixed(0)}%`, bad: false }
  return { text: `${cost > own ? 'Costs more' : 'Costs less'} than yours: ACOS ${cost.toFixed(0)}% against ${own.toFixed(0)}%`, bad: cost > own }
}
