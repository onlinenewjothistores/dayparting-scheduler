import { describe, expect, it } from 'vitest'
import { startTerms, toRows, toTerms } from '../supabase/functions/_shared/amazonReport.ts'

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

it('keyword report asks for the keyword fields and adds the days together', async () => {
  let asked: string[] = []
  const http = (async (url: string, init?: { body: string }) => {
    const u = String(url)
    if (u.includes('advertiserAccounts')) return Response.json({ advertiserAccounts: [{ advertiserAccountId: 'A', alternateIds: [{ profileId: 'P' }] }] })
    if (u.includes('create/reports')) { asked = JSON.parse(init!.body).reports[0].query.fields; return Response.json({ success: [{ report: { reportId: 'R' } }] }) }
    return Response.json({ access_token: 't' })
  }) as typeof fetch
  const id = await startTerms({ region: 'EU', profileId: 'P', clientId: 'c', clientSecret: 's', refreshToken: 'r' }, 'keywords', '2026-12-18', '2026-12-31', http)
  expect(id).toBe('R')
  expect(asked).toContain('targeting.value')
  expect(asked).toContain('metric.clicks')
  const kw = { 'targeting.value': 'trolley cover', 'targetingMatchType.value': 'EXACT' }
  expect(toTerms([row(kw), row(kw), row({ ...kw, 'targeting.value': 'bag' })], 'keywords')).toMatchObject([
    { campaign: 'A', value: 'trolley cover', by: 'EXACT', impressions: 200, clicks: 10, spend: 24.6, orders: 2, sales: 398 },
    { campaign: 'A', value: 'bag', by: 'EXACT', impressions: 100, clicks: 5, spend: 12.3, orders: 1, sales: 199 },
  ])
  expect(toTerms([], 'searchTerms')).toEqual([])
  expect(() => toTerms([row()], 'searchTerms')).toThrow('unexpected format')
})
