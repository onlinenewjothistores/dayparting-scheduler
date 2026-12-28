// Amazon Ads API calls (Sponsored Products). Built from the Amazon Ads docs read
// in December 2026; not yet exercised against a live account.
export type Region = 'NA' | 'EU' | 'FE'
type Fetch = typeof fetch

const API: Record<Region, string> = {
  NA: 'https://advertising-api.amazon.com',
  EU: 'https://advertising-api-eu.amazon.com', // India is here
  FE: 'https://advertising-api-fe.amazon.com',
}
const TOKEN: Record<Region, string> = {
  NA: 'https://api.amazon.com/auth/o2/token',
  EU: 'https://api.amazon.co.uk/auth/o2/token',
  FE: 'https://api.amazon.co.jp/auth/o2/token',
}

export interface Credentials {
  region: Region; clientId: string; clientSecret: string; refreshToken: string; profileId: string
}

async function accessToken(c: Credentials, http: Fetch): Promise<string> {
  const res = await http(TOKEN[c.region], {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({
      grant_type: 'refresh_token', refresh_token: c.refreshToken,
      client_id: c.clientId, client_secret: c.clientSecret,
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token)
    throw new Error(`Amazon login failed (${res.status}): ${data.error_description ?? data.error ?? 'check the Client ID, Secret and Refresh Token'}`)
  return data.access_token
}

const headers = (c: Credentials, token: string, scope: boolean): Record<string, string> => ({
  'Amazon-Advertising-API-ClientId': c.clientId,
  Authorization: `Bearer ${token}`,
  ...(scope ? { 'Amazon-Advertising-API-Scope': c.profileId, 'Content-Type': 'application/json' } : {}),
})

/** Read-only: confirms the login works and the Profile ID exists. */
export async function testConnection(c: Credentials, http: Fetch = fetch): Promise<{ ok: boolean; message: string }> {
  const res = await http(`${API[c.region]}/v2/profiles`, { headers: headers(c, await accessToken(c, http), false) })
  const data = await res.json().catch(() => null)
  if (!res.ok || !Array.isArray(data))
    return { ok: false, message: `Amazon refused the request (${res.status}): ${data?.message ?? data?.code ?? 'unknown error'}` }
  const match = data.find((p) => String(p.profileId) === c.profileId)
  if (match) return { ok: true, message: `Connected. Profile ${c.profileId} (${match.countryCode}, ${match.currencyCode}).` }
  const list = data.map((p) => `${p.profileId} (${p.countryCode})`).join(', ') || 'none'
  return { ok: false, message: `Login works, but Profile ID ${c.profileId} was not found. Available: ${list}.` }
}

export interface AdInput {
  name: string; dailyBudget: number; bid: number
  productId: string; productIdType: 'SKU' | 'ASIN'
  keywords: string[]; matchType: 'EXACT' | 'PHRASE' | 'BROAD'; startDate: string // YYYY-MM-DD, IST
}

export function validateAd(a: AdInput, today: string): string[] {
  const out: string[] = []
  if (!a.name || a.name.length > 128) out.push('Enter a campaign name (up to 128 characters).')
  if (!(a.dailyBudget > 0)) out.push('Daily budget must be more than ₹0.')
  if (!(a.bid > 0)) out.push('Bid must be more than ₹0.')
  if (a.bid > a.dailyBudget) out.push('Bid cannot be more than the daily budget.')
  if (!['SKU', 'ASIN'].includes(a.productIdType) || !a.productId) out.push('Enter your product SKU or ASIN.')
  if (!a.keywords.length || a.keywords.length > 100) out.push('Enter 1 to 100 keywords.')
  if (!['EXACT', 'PHRASE', 'BROAD'].includes(a.matchType)) out.push('Choose a match type.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.startDate) || a.startDate < today) out.push('Start date cannot be in the past.')
  return out
}

export interface AdResult {
  ok: boolean; campaignId?: string; adGroupId?: string; adId?: string; keywords: number; errors: string[]
}

/**
 * Campaign -> ad group -> product ad -> keywords. The campaign is created PAUSED, so
 * nothing can spend. Creates are never retried: a retry could make a duplicate.
 */
export async function createAd(c: Credentials, a: AdInput, http: Fetch = fetch, now = new Date()): Promise<AdResult> {
  const token = await accessToken(c, http)
  const result: AdResult = { ok: false, keywords: 0, errors: [] }

  async function create(path: string, key: string, items: object[], step: string) {
    const res = await http(`${API[c.region]}/adsApi/v1/create/${path}`, {
      method: 'POST', headers: headers(c, token, true), body: JSON.stringify({ [key]: items }),
    })
    const data = await res.json().catch(() => null)
    for (const item of data?.error ?? [])
      for (const e of item.errors ?? []) result.errors.push(`${step}: ${e.message ?? e.code}`)
    const success = data?.success ?? []
    if (!res.ok || (!success.length && !data?.error?.length))
      result.errors.push(`${step}: Amazon returned ${res.status} ${data?.message ?? data?.code ?? ''}`.trim())
    return success
  }

  // A start time in the past is rejected, so "today" means a few minutes from now.
  const midnight = Date.parse(`${a.startDate}T00:00:00+05:30`)
  const start = new Date(Math.max(midnight, now.getTime() + 5 * 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const common = { adProduct: 'SPONSORED_PRODUCTS' }

  const [campaign] = await create('campaigns', 'campaigns', [{
    ...common, name: a.name, state: 'PAUSED', startDateTime: start,
    autoCreationSettings: { autoCreateTargets: false },
    marketplaceScope: 'SINGLE_MARKETPLACE', countries: ['IN'], marketplaces: ['IN'],
    budgets: [{
      budgetType: 'MONETARY', recurrenceTimePeriod: 'DAILY',
      budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: a.dailyBudget } } },
    }],
  }], 'Campaign')
  result.campaignId = campaign?.campaign?.campaignId
  if (!result.campaignId) return result

  const [group] = await create('adGroups', 'adGroups', [{
    ...common, campaignId: result.campaignId, name: `${a.name} - ad group`, state: 'ENABLED', bid: { defaultBid: a.bid },
  }], 'Ad group')
  result.adGroupId = group?.adGroup?.adGroupId
  if (!result.adGroupId) return result

  const [ad] = await create('ads', 'ads', [{
    ...common, adGroupId: result.adGroupId, adType: 'PRODUCT_AD', state: 'ENABLED',
    creative: { productCreative: { productCreativeSettings: {
      advertisedProduct: { productId: a.productId, productIdType: a.productIdType },
    } } },
  }], 'Product ad')
  result.adId = ad?.ad?.adId

  const targets = await create('targets', 'targets', a.keywords.map((keyword) => ({
    ...common, adGroupId: result.adGroupId, targetType: 'KEYWORD', negative: false, state: 'ENABLED',
    bid: { bid: a.bid }, targetDetails: { keywordTarget: { keyword, matchType: a.matchType } },
  })), 'Keyword')
  result.keywords = targets.length
  result.ok = !!result.adId && result.keywords === a.keywords.length
  return result
}
