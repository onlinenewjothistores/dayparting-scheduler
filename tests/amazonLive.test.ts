import { describe, expect, it } from 'vitest'
import type { Credentials } from '../supabase/functions/_shared/amazon.ts'
import { connect } from '../supabase/functions/_shared/amazonLive.ts'

const creds: Credentials = { region: 'EU', clientId: 'cid', clientSecret: 'sec', refreshToken: 'ref', profileId: '111' }
const budget = (value: number) => [{ budgetType: 'MONETARY', recurrenceTimePeriod: 'DAILY', budgetValue: { monetaryBudgetValue: { monetaryBudget: { value } } } }]
const campaign = { campaignId: 'C1', name: 'Old', state: 'ENABLED', budgets: budget(500) }
const target = { targetId: 'T1', campaignId: 'C1', adGroupId: 'G1', state: 'ENABLED', bid: { bid: 8 }, targetDetails: { keywordTarget: { keyword: 'soap', matchType: 'EXACT' } } }

function fake(update: unknown = { success: [{ index: 0 }] }) {
  const calls: { path: string; body: any }[] = []
  const http = (async (url: string, init: any) => {
    const path = url.split('/adsApi/v1/')[1]
    if (!path) return Response.json({ access_token: 'T' })
    const body = JSON.parse(init.body)
    calls.push({ path, body })
    if (path === 'query/campaigns')
      return Response.json(body.nextToken || body.campaignIdFilter ? { campaigns: [campaign] } : { campaigns: [campaign], nextToken: 'n' })
    if (path === 'query/targets') return Response.json({ targets: [target] })
    if (path.startsWith('update/')) return Response.json(update, { status: 207 })
    return Response.json({})
  }) as typeof fetch
  return { http, calls }
}
const updates = (calls: { path: string; body: any }[]) => calls.filter((c) => c.path.startsWith('update/'))

describe('existing Amazon campaigns', () => {
  it('reads every page without changing anything', async () => {
    const { http, calls } = fake()
    const list = await (await connect(creds, http)).campaigns()
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ id: 'C1', name: 'Old', budget: 500 })
    expect(updates(calls)).toEqual([])
  })

  it('sends only the changed field and reports the old value', async () => {
    const { http, calls } = fake()
    const done = await (await connect(creds, http)).change({ kind: 'target', id: 'T1', campaignId: 'C1', bid: 9 })
    expect(updates(calls)).toEqual([{ path: 'update/targets', body: { targets: [{ targetId: 'T1', bid: { bid: 9 } }] } }])
    expect(done).toMatchObject({ before: 8, after: 9, campaignName: 'Old' })
  })

  it('refuses unsafe changes before calling update', async () => {
    const { http, calls } = fake()
    const amazon = await connect(creds, http)
    await expect(amazon.change({ kind: 'target', id: 'T1', campaignId: 'C1', bid: 600 })).rejects.toThrow('daily budget')
    await expect(amazon.change({ kind: 'campaign', id: 'C1', campaignId: 'C1', budget: 0 })).rejects.toThrow('above')
    await expect(amazon.change({ kind: 'campaign', id: 'C1', campaignId: 'C1', state: 'ARCHIVED' as never })).rejects.toThrow('State')
    await expect(amazon.change({ kind: 'target', id: 'OTHER', campaignId: 'C1', bid: 9 })).rejects.toThrow('not found')
    expect(updates(calls)).toEqual([])
  })

  it('updates bidding and keeps adjustments it does not edit', async () => {
    const { http, calls } = fake()
    await (await connect(creds, http)).change({ kind: 'campaign', id: 'C1', campaignId: 'C1',
      bidding: { strategy: 'MANUAL', topOfSearch: 50, restOfSearch: 0, productPages: 10 } })
    expect(updates(calls)[0].body.campaigns[0]).toEqual({ campaignId: 'C1', optimizations: { bidSettings: {
      bidStrategy: 'MANUAL', bidAdjustments: { placementBidAdjustments: [
        { placement: 'TOP_OF_SEARCH', percentage: 50 }, { placement: 'REST_OF_SEARCH', percentage: 0 },
        { placement: 'PRODUCT_PAGE', percentage: 10 },
      ] },
    } } })
  })

  it('reports an Amazon rejection', async () => {
    const { http } = fake({ error: [{ index: 0, errors: [{ message: 'Budget too low' }] }] })
    const amazon = await connect(creds, http)
    await expect(amazon.change({ kind: 'campaign', id: 'C1', campaignId: 'C1', budget: 1 })).rejects.toThrow('Budget too low')
  })
})
