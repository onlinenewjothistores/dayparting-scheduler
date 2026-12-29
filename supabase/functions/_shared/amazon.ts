// Amazon Ads API calls (Sponsored Products). Built from the Amazon Ads docs read
// in December 2026; not yet exercised against a live account.
export type Region = 'NA' | 'EU' | 'FE'
type Fetch = typeof fetch

export const API: Record<Region, string> = {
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

export async function accessToken(c: Credentials, http: Fetch): Promise<string> {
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

export const headers = (c: Credentials, token: string, scope: boolean): Record<string, string> => ({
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

export type MatchType = 'EXACT' | 'PHRASE' | 'BROAD'
export type BidStrategy = 'SALES_DOWN_ONLY' | 'SALES_UP_AND_DOWN' | 'MANUAL'
export interface Keyword { text: string; matchType: MatchType; bid: number }

/** The same choices as the Sponsored Products campaign form in the Amazon Ads console. */
export interface AdInput {
  name: string; startDate: string; endDate: string // YYYY-MM-DD in IST; endDate '' = none
  dailyBudget: number; targeting: 'AUTO' | 'MANUAL'
  bidStrategy: BidStrategy
  topOfSearch: number; restOfSearch: number; productPages: number // % increase
  adGroupName: string; bid: number
  productIdType: 'SKU' | 'ASIN'; productIds: string[]
  keywords: Keyword[] // manual targeting only
  negativeKeywords: string[]; negativeMatchType: 'EXACT' | 'PHRASE'
}

export function validateAd(a: AdInput, today: string): string[] {
  const out: string[] = []
  const date = /^\d{4}-\d{2}-\d{2}$/
  if (!a.name || a.name.length > 128) out.push('Enter a campaign name (up to 128 characters).')
  if (!date.test(a.startDate) || a.startDate < today) out.push('Start date cannot be in the past.')
  if (a.endDate && (!date.test(a.endDate) || a.endDate < a.startDate)) out.push('End date cannot be before the start date.')
  if (!(a.dailyBudget > 0)) out.push('Daily budget must be more than ₹0.')
  if (!['AUTO', 'MANUAL'].includes(a.targeting)) out.push('Choose automatic or manual targeting.')
  if (!['SALES_DOWN_ONLY', 'SALES_UP_AND_DOWN', 'MANUAL'].includes(a.bidStrategy)) out.push('Choose a bidding strategy.')
  if (![a.topOfSearch, a.restOfSearch, a.productPages].every((p) => Number.isInteger(p) && p >= 0 && p <= 900))
    out.push('Placement adjustments must be whole numbers from 0 to 900.')
  if (!a.adGroupName) out.push('Enter an ad group name.')
  if (!(a.bid > 0)) out.push('Default bid must be more than ₹0.')
  if (a.bid > a.dailyBudget) out.push('Default bid cannot be more than the daily budget.')
  if (!['SKU', 'ASIN'].includes(a.productIdType) || !a.productIds.length || a.productIds.length > 50)
    out.push('Add 1 to 50 products by SKU or ASIN.')
  if (a.targeting === 'MANUAL') {
    if (!a.keywords.length || a.keywords.length > 200) out.push('Add 1 to 200 keywords.')
    if (a.keywords.some((k) => !k.text || !(k.bid > 0) || !['EXACT', 'PHRASE', 'BROAD'].includes(k.matchType)))
      out.push('Every keyword needs a match type and a bid above ₹0.')
  }
  if (a.negativeKeywords.length > 200) out.push('Add at most 200 negative keywords.')
  if (!['EXACT', 'PHRASE'].includes(a.negativeMatchType)) out.push('Choose a negative match type.')
  return out
}

export interface AdResult {
  ok: boolean; campaignId?: string; adGroupId?: string
  ads: number; keywords: number; negatives: number; errors: string[]
}

/**
 * Campaign -> ad group -> product ads -> keywords -> negative keywords. The campaign is
 * created PAUSED, so nothing can spend. Creates are never retried: that could duplicate.
 */
export async function createAd(c: Credentials, a: AdInput, http: Fetch = fetch, now = new Date()): Promise<AdResult> {
  const token = await accessToken(c, http)
  const result: AdResult = { ok: false, ads: 0, keywords: 0, negatives: 0, errors: [] }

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

  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
  // A start time in the past is rejected, so "today" means a few minutes from now.
  const start = iso(Math.max(Date.parse(`${a.startDate}T00:00:00+05:30`), now.getTime() + 5 * 60_000))
  const common = { adProduct: 'SPONSORED_PRODUCTS' }
  const placements = ([
    ['TOP_OF_SEARCH', a.topOfSearch], ['REST_OF_SEARCH', a.restOfSearch], ['PRODUCT_PAGE', a.productPages],
  ] as const).filter(([, percentage]) => percentage > 0).map(([placement, percentage]) => ({ placement, percentage }))

  const [campaign] = await create('campaigns', 'campaigns', [{
    ...common, name: a.name, state: 'PAUSED', startDateTime: start,
    ...(a.endDate ? { endDateTime: iso(Date.parse(`${a.endDate}T23:59:59+05:30`)) } : {}),
    autoCreationSettings: { autoCreateTargets: a.targeting === 'AUTO' },
    marketplaceScope: 'SINGLE_MARKETPLACE', countries: ['IN'], marketplaces: ['IN'],
    budgets: [{
      budgetType: 'MONETARY', recurrenceTimePeriod: 'DAILY',
      budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: a.dailyBudget } } },
    }],
    optimizations: { bidSettings: {
      bidStrategy: a.bidStrategy,
      ...(placements.length ? { bidAdjustments: { placementBidAdjustments: placements } } : {}),
    } },
  }], 'Campaign')
  result.campaignId = campaign?.campaign?.campaignId
  if (!result.campaignId) return result

  const [group] = await create('adGroups', 'adGroups', [{
    ...common, campaignId: result.campaignId, name: a.adGroupName, state: 'ENABLED', bid: { defaultBid: a.bid },
  }], 'Ad group')
  result.adGroupId = group?.adGroup?.adGroupId
  if (!result.adGroupId) return result
  const adGroupId = result.adGroupId

  result.ads = (await create('ads', 'ads', a.productIds.map((productId) => ({
    ...common, adGroupId, adType: 'PRODUCT_AD', state: 'ENABLED',
    creative: { productCreative: { productCreativeSettings: {
      advertisedProduct: { productId, productIdType: a.productIdType },
    } } },
  })), 'Product ad')).length

  const target = (keyword: string, matchType: MatchType, negative: boolean) => ({
    ...common, adGroupId, targetType: 'KEYWORD', negative, state: 'ENABLED',
    targetDetails: { keywordTarget: { keyword, matchType } },
  })
  const keywords = a.targeting === 'MANUAL' ? a.keywords : []
  if (keywords.length)
    result.keywords = (await create('targets', 'targets',
      keywords.map((k) => ({ ...target(k.text, k.matchType, false), bid: { bid: k.bid } })), 'Keyword')).length
  if (a.negativeKeywords.length)
    result.negatives = (await create('targets', 'targets',
      a.negativeKeywords.map((k) => target(k, a.negativeMatchType, true)), 'Negative keyword')).length

  result.ok = result.ads === a.productIds.length && result.keywords === keywords.length &&
    result.negatives === a.negativeKeywords.length
  return result
}
