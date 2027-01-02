import { expect, it } from 'vitest'
import { spentBy } from '../src/lib/summary.ts'

it('adds spend and clicks per campaign, keeps today apart and ignores sample rows', () => {
  const row = (campaign_name: string, date: string, spend: number, is_sample = false) => ({ campaign_name, date, spend, clicks: spend * 2, orders: 1, sales: spend * 4, is_sample })
  const got = spentBy([row('A', '2026-12-30', 5), row('A', '2026-12-31', 2), row('A', '2026-12-31', 1), row('B', '2026-12-30', 4), row('C', '2026-12-31', 9, true)], '2026-12-31', '2026-12-30')
  expect([...got]).toEqual([['A', { total: 8, clicks: 16, orders: 3, sales: 32, today: { spend: 3, clicks: 6 }, yesterday: { spend: 5, clicks: 10, orders: 1 } }], ['B', { total: 4, clicks: 8, orders: 1, sales: 16, today: null, yesterday: { spend: 4, clicks: 8, orders: 1 } }]])
})
