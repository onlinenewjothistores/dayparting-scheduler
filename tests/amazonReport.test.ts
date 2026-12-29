import { describe, expect, it } from 'vitest'
import { toRows } from '../supabase/functions/_shared/amazonReport.ts'

const row = (over: Record<string, unknown> = {}) => ({
  'date.value': '2026-12-28', 'hour.value': 9, 'campaign.name': 'A', 'metric.impressions': 100,
  'metric.clicks': 5, 'metric.totalCost': 12.3, 'metric.purchases': 1, 'metric.sales': 199, ...over,
})

describe('Amazon report rows', () => {
  it('adds up rows that share a date, hour and campaign', () => {
    expect(toRows([row(), row(), row({ 'hour.value': 10 })], 'hourly')).toEqual([
      { date: '2026-12-28', hour: 9, campaign_name: 'A', impressions: 200, clicks: 10, spend: 24.6, orders: 2, sales: 398 },
      { date: '2026-12-28', hour: 10, campaign_name: 'A', impressions: 100, clicks: 5, spend: 12.3, orders: 1, sales: 199 },
    ])
  })

  it('stores daily rows without an hour and stops on an unknown format', () => {
    expect(toRows([row()], 'daily')[0].hour).toBeNull()
    expect(() => toRows([{ date: 'x' }], 'daily')).toThrow('unexpected format')
  })
})
