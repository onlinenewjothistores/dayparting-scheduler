import { describe, expect, it } from 'vitest'
import type { LiveCampaign } from '../supabase/functions/_shared/amazonLive.ts'
import { byName, campaignDate, filterCampaigns, rangeDates, toCsv } from '../src/lib/campaignView.ts'

const c = (name: string, extra: Partial<LiveCampaign> = {}) =>
  ({ name, state: 'ENABLED', delivery: '', reasons: [], topOfSearch: 0, ...extra }) as LiveCampaign
const row = (campaign_name: string, spend: number, orders: number) =>
  ({ date: '2026-12-01', hour: null, campaign_name, impressions: 1, clicks: 2, spend, orders, sales: 0 })

describe('campaign table', () => {
  const list = [c('Alpha', { topOfSearch: 20 }), c('Beta', { state: 'PAUSED' }), c('Gamma', { reasons: ['CAMPAIGN_OUT_OF_BUDGET'] })]
  const stats = byName([row('Alpha', 5, 0), row('Alpha', 5, 0), row('Beta', 9, 1)])
  const names = (f: Partial<Parameters<typeof filterCampaigns>[2]>) =>
    filterCampaigns(list, stats, { search: '', state: '', quick: '', ...f }).map((x) => x.name)

  it('adds up report rows per campaign', () => expect(stats.get('Alpha')).toMatchObject({ spend: 10, clicks: 4 }))
  it('filters by name, state and quick filter', () => {
    expect(names({})).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(names({ search: ' bet ' })).toEqual(['Beta'])
    expect(names({ state: 'ENABLED' })).toEqual(['Alpha', 'Gamma'])
    expect(names({ quick: 'noOrders' })).toEqual(['Alpha'])
    expect(names({ quick: 'outOfBudget' })).toEqual(['Gamma'])
    expect(names({ quick: 'topBoost' })).toEqual(['Alpha'])
  })
  it('shows dates in Indian time', () => {
    expect(campaignDate('2026-10-15T20:00:00Z')).toContain('16')
    expect(campaignDate('')).toBe('')
  })
  it('works out date ranges', () => {
    expect(rangeDates('Last 30 days', '2026-12-30')).toEqual(['2026-12-01', '2026-12-30'])
    expect(rangeDates('Yesterday', '2027-01-01')).toEqual(['2026-12-31', '2026-12-31'])
    expect(rangeDates('This month', '2026-12-30')).toEqual(['2026-12-01', '2026-12-30'])
    expect(rangeDates('Last month', '2027-01-15')).toEqual(['2026-12-01', '2026-12-31'])
  })
  it('exports safe CSV', () => expect(toCsv([['=1+1', 'a,b', -3]])).toBe(`'=1+1,"a,b",-3`))
})
