import { expect, it } from 'vitest'
import { lines, verdict } from '../src/lib/compare.ts'

const t = (spend: number, clicks: number, orders = 0, sales = 0) => ({ impressions: 1, clicks, spend, orders, sales })

it('puts today, yesterday and 14 days of each name side by side', () => {
  const row = (value: string, all: ReturnType<typeof t>, days = {}) => ({ campaign: 'A', value, by: '', ...all, days })
  const got = lines([
    row('safari bag', t(30, 3, 1, 60), { '2027-01-02': t(5, 1), '2027-01-01': t(10, 2, 1, 60) }),
    row('safari trolley', t(20, 2), { '2027-01-02': t(4, 1) }),
    row('other', t(99, 9)),
  ], (r) => (r.value.startsWith('safari') ? 'Safari' : ''), '2027-01-02', '2027-01-01')
  expect(got.map((l) => [l.name, l.all.clicks, l.all.orders, l.today.clicks, l.yesterday.clicks, l.yesterday.orders])).toEqual([['Safari', 5, 1, 2, 2, 1]])
  expect(verdict(t(50, 5, 1, 100), t(10, 1, 1, 100))).toEqual({ text: 'Costs more than yours: ACOS 50% against 10%', bad: true })
  expect(verdict(t(50, 5))).toEqual({ text: 'Money spent, no orders', bad: true })
  expect(verdict(t(5, 1, 1, 100)).bad).toBe(false)
})
