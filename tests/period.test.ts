import { expect, it } from 'vitest'
import { toTerms } from '../supabase/functions/_shared/amazonReport.ts'
import { onDate, periodText } from '../src/lib/period.ts'

const raw = (date: string, value: string, cost: number) => ({
  'date.value': date, 'campaign.name': 'A', 'targeting.value': value, 'targetingMatchType.value': 'BROAD',
  'metric.impressions': 10, 'metric.clicks': 2, 'metric.totalCost': cost, 'metric.purchases': 0, 'metric.sales': 0,
})

it('keeps the last two dates apart, so one day can be shown alone', () => {
  const rows = toTerms([raw('2026-12-30', 'old', 7), raw('2027-01-01', 'bag', 3), raw('2027-01-02', 'bag', 5), raw('2027-01-02', 'bag', 1)], 'keywords')
  expect(rows.map((r) => [r.value, r.spend, Object.keys(r.days ?? {})])).toEqual([['bag', 9, ['2027-01-01', '2027-01-02']], ['old', 7, []]])
  expect(onDate(rows, '2027-01-02').map((r) => [r.value, r.spend, r.clicks])).toEqual([['bag', 6, 4]])
  expect(onDate(rows, '2027-01-01').map((r) => r.spend)).toEqual([3])
  expect(periodText('all', '2027-01-02', '2027-01-02', rows)).toContain('20 Dec 2026 – 02 Jan 2027')
  expect(periodText('today', '2027-01-02', '2027-01-01', rows)).toContain('Not fetched yet')
  expect(periodText('yesterday', '2027-01-02', '2027-01-02', [{ ...rows[0], days: undefined }])).toContain('once to see single days')
})
