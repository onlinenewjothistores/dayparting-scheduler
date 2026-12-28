import { describe, expect, it } from 'vitest'
import { createAd, testConnection, validateAd, type AdInput, type Credentials } from '../supabase/functions/_shared/amazon.ts'

const creds: Credentials = { region: 'EU', clientId: 'cid', clientSecret: 'sec', refreshToken: 'ref', profileId: '111' }
const input: AdInput = { name: 'N', dailyBudget: 500, bid: 10, productId: 'SKU1', productIdType: 'SKU', keywords: ['a', 'b'], matchType: 'EXACT', startDate: '2026-12-29' }

function fake(replies: Record<string, unknown>) {
  const calls: { url: string; body: any; headers: any }[] = []
  const http = (async (url: string, init: any = {}) => {
    calls.push({ url, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined, headers: init.headers })
    const key = Object.keys(replies).find((k) => url.endsWith(k))!
    return new Response(JSON.stringify(replies[key]), { status: url.includes('/create/') ? 207 : 200 })
  }) as typeof fetch
  return { http, calls }
}
const ok = { token: { access_token: 'T' } }
const replies = {
  '/auth/o2/token': ok.token,
  '/create/campaigns': { success: [{ index: 0, campaign: { campaignId: 'C1' } }] },
  '/create/adGroups': { success: [{ index: 0, adGroup: { adGroupId: 'G1' } }] },
  '/create/ads': { success: [{ index: 0, ad: { adId: 'A1' } }] },
  '/create/targets': { success: [{ index: 0 }, { index: 1 }] },
}

describe('Amazon Ads calls', () => {
  it('creates a paused campaign in India, then group, ad and keywords', async () => {
    const { http, calls } = fake(replies)
    const r = await createAd(creds, input, http, new Date('2026-12-28T10:00:00Z'))
    expect(r).toMatchObject({ ok: true, campaignId: 'C1', adGroupId: 'G1', adId: 'A1', keywords: 2 })
    expect(calls[1].url).toBe('https://advertising-api-eu.amazon.com/adsApi/v1/create/campaigns')
    expect(calls[1].body.campaigns[0]).toMatchObject({ state: 'PAUSED', countries: ['IN'], startDateTime: '2026-12-28T18:30:00Z' })
    expect(calls[1].headers['Amazon-Advertising-API-Scope']).toBe('111')
    expect(calls).toHaveLength(5)
  })
  it('stops after a rejected campaign and reports why, without retrying', async () => {
    const { http, calls } = fake({ ...replies, '/create/campaigns': { error: [{ index: 0, errors: [{ message: 'Budget too low' }] }] } })
    const r = await createAd(creds, input, http)
    expect(r).toMatchObject({ ok: false, errors: ['Campaign: Budget too low'] })
    expect(r.campaignId).toBeUndefined()
    expect(calls).toHaveLength(2)
  })
  it('tests the profile ID without writing anything', async () => {
    const { http } = fake({ '/auth/o2/token': ok.token, '/v2/profiles': [{ profileId: 222, countryCode: 'IN' }] })
    expect((await testConnection(creds, http)).message).toContain('222 (IN)')
  })
  it('validates input', () => {
    expect(validateAd(input, '2026-12-28')).toEqual([])
    expect(validateAd({ ...input, keywords: [], startDate: '2026-01-01' }, '2026-12-28')).toHaveLength(2)
  })
})
