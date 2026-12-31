// Reading and editing existing Sponsored Products entities (Amazon Ads API v1
// query/* and update/*). Nothing here creates, archives or deletes.
import { accessToken, API, headers, type Credentials } from './amazon.ts'
import { MIN_BID } from './engine.ts'
import { bidProblem, DEFAULT_MAX_BID } from './limits.ts'

type Fetch = typeof fetch
export type Kind = 'campaign' | 'adGroup' | 'target'
export type State = 'ENABLED' | 'PAUSED' | 'ARCHIVED'

export interface Bidding { strategy: string; topOfSearch: number; restOfSearch: number; productPages: number }
const PLACEMENTS = [['TOP_OF_SEARCH', 'topOfSearch'], ['REST_OF_SEARCH', 'restOfSearch'], ['PRODUCT_PAGE', 'productPages']] as const
const describe = (b: Bidding) => `${b.strategy || 'none'}, top ${b.topOfSearch}%, rest ${b.restOfSearch}%, product pages ${b.productPages}%`

export interface LiveCampaign extends Bidding {
  id: string; name: string; state: State; delivery: string; reasons: string[]
  /** Amazon's second ID for the same campaign, when it sends one. */
  globalId?: string
  budget: number | null; targeting: 'AUTO' | 'MANUAL'; start: string; end: string
}
export interface LiveAdGroup { id: string; name: string; state: State; bid: number | null }
export interface LiveTarget { id: string; adGroupId: string; label: string; match: string; negative: boolean; state: State; bid: number | null }
export interface LiveAd { id: string; adGroupId: string; product: string; state: State }
export interface LiveDetails { adGroups: LiveAdGroup[]; targets: LiveTarget[]; ads: LiveAd[] }
export interface Change { kind: Kind; id: string; campaignId: string; state?: 'ENABLED' | 'PAUSED'; budget?: number; bid?: number; bidding?: Bidding }

const PLURAL = { campaign: 'campaigns', adGroup: 'adGroups', target: 'targets' } as const

/** One login per request; every call goes to the same profile. */
export async function connect(c: Credentials, http: Fetch = fetch) {
  const token = await accessToken(c, http)

  async function post(path: string, body: object) {
    const res = await http(`${API[c.region]}/adsApi/v1/${path}`, {
      method: 'POST', headers: headers(c, token, true), body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data)
      throw new Error(`Amazon refused the request (${res.status}): ${data?.message ?? data?.code ?? 'unknown error'}`)
    return data
  }

  // deno-lint-ignore no-explicit-any
  async function query(entity: string, filter: Record<string, unknown> = {}): Promise<any[]> {
    const out = []
    let nextToken: string | undefined
    for (let page = 0; page < 30; page++) {
      const data = await post(`query/${entity}`, {
        adProductFilter: { include: ['SPONSORED_PRODUCTS'] }, ...filter, ...(nextToken ? { nextToken } : {}),
      })
      out.push(...(data[entity] ?? []))
      nextToken = data.nextToken
      if (!nextToken) return out
    }
    throw new Error('Amazon returned too many pages to show')
  }

  const only = (id: string) => ({ include: [id] })

  return {
    /** Default bid of each campaign's first ad group. */
    async defaultBids(): Promise<Map<string, number>> {
      const out = new Map<string, number>()
      for (const g of await query('adGroups', { stateFilter: { include: ['ENABLED', 'PAUSED'] } }))
        if (g.bid?.defaultBid && !out.has(g.campaignId)) out.set(g.campaignId, g.bid.defaultBid)
      return out
    },

    async campaigns(): Promise<LiveCampaign[]> {
      return (await query('campaigns', { stateFilter: { include: ['ENABLED', 'PAUSED'] } })).map(toCampaign)
    },

    async details(campaignId: string): Promise<LiveDetails> {
      const filter = { campaignIdFilter: only(campaignId) }
      const [groups, targets, ads] = await Promise.all([query('adGroups', filter), query('targets', filter), query('ads', filter)])
      return {
        adGroups: groups.map((g) => ({ id: g.adGroupId, name: g.name, state: g.state, bid: g.bid?.defaultBid ?? null })),
        targets: targets.map(toTarget),
        ads: ads.map((a) => {
          const p = a.creative?.productCreative?.productCreativeSettings?.advertisedProduct
          return { id: a.adId, adGroupId: a.adGroupId, state: a.state, product: p?.productId ?? p?.resolvedProductId ?? '' }
        }),
      }
    },

    /** Many bids of one kind in one request. The caller has checked each amount. Never retried. */
    async setBids(campaignId: string, kind: 'adGroup' | 'target', bids: { id: string; bid: number }[]): Promise<Map<string, string>> {
      if (bids.some((b) => !(b.bid >= MIN_BID && b.bid <= 1_000_000))) throw new Error(`A bid must be at least ₹${MIN_BID}`)
      const items = bids.map((b) => ({ [`${kind}Id`]: b.id, bid: kind === 'adGroup' ? { defaultBid: b.bid } : { bid: b.bid } }))
      const data = await post(`update/${PLURAL[kind]}`, { [PLURAL[kind]]: items })
      // Only what Amazon lists as done counts as done.
      // deno-lint-ignore no-explicit-any
      const done = new Set((data.success ?? []).map((s: any) => s.index))
      // deno-lint-ignore no-explicit-any
      const why = new Map<number, string>((data.error ?? []).map((e: any) => [e.index, (e.errors ?? []).map((x: any) => x.message ?? x.code).join(' | ')]))
      return new Map(bids.flatMap((b, i) => done.has(i) ? [] : [[b.id, why.get(i) || 'no reason given']]))
    },

    /** Changes one field. Reads the current value first so the log is truthful. Never retried. */
    async change(ch: Change, limits: { maxBid?: number; confirmedLarge?: boolean } = {}): Promise<{ campaignName: string; before: number | string; after: number | string; label: string }> {
      const fields = [ch.state, ch.budget, ch.bid, ch.bidding].filter((v) => v !== undefined)
      if (fields.length !== 1) throw new Error('Change one thing at a time')
      if (ch.state && !['ENABLED', 'PAUSED'].includes(ch.state)) throw new Error('State must be ENABLED or PAUSED')
      if (ch.budget !== undefined && ch.kind !== 'campaign') throw new Error('Only a campaign has a daily budget')
      if (ch.bid !== undefined && ch.kind === 'campaign') throw new Error('A campaign has no bid')
      if (ch.bidding) {
        if (ch.kind !== 'campaign') throw new Error('Bidding settings belong to a campaign')
        if (!['SALES_DOWN_ONLY', 'SALES_UP_AND_DOWN', 'MANUAL'].includes(ch.bidding.strategy)) throw new Error('Choose a bidding strategy')
        if (!PLACEMENTS.every(([, k]) => Number.isInteger(ch.bidding![k]) && ch.bidding![k] >= 0 && ch.bidding![k] <= 900))
          throw new Error('Placement adjustments must be whole numbers from 0 to 900')
      }
      const money = ch.budget ?? ch.bid
      if (money !== undefined && !(money > 0 && money <= 1_000_000)) throw new Error('Enter an amount above ₹0')

      const [campaign] = await query('campaigns', { campaignIdFilter: only(ch.campaignId) })
      if (!campaign) throw new Error('Campaign not found on Amazon')
      let entity = campaign
      if (ch.kind === 'adGroup') [entity] = await query('adGroups', { adGroupIdFilter: only(ch.id) })
      if (ch.kind === 'target') [entity] = await query('targets', { targetIdFilter: only(ch.id) })
      const ids = { campaign: entity?.campaignId, adGroup: entity?.adGroupId, target: entity?.targetId }
      if (!entity || ids[ch.kind] !== ch.id || (entity.campaignId && entity.campaignId !== ch.campaignId))
        throw new Error('Item not found on Amazon')
      if (entity.state === 'ARCHIVED') throw new Error('Archived items cannot be changed')

      const current = toCampaign(campaign)
      if (ch.bid !== undefined && current.budget !== null && ch.bid > current.budget)
        throw new Error('A bid cannot be more than the daily budget')

      const item: Record<string, unknown> = { [`${ch.kind}Id`]: ch.id }
      let before: number | string | null = entity.state
      if (ch.state) item.state = ch.state
      if (ch.budget !== undefined) {
        before = current.budget
        if (before === null) throw new Error('This campaign has no daily budget to change')
        item.budgets = [{ budgetType: 'MONETARY', recurrenceTimePeriod: 'DAILY', budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: ch.budget } } } }]
      }
      let after: number | string = (ch.state ?? money)!
      if (ch.bidding) {
        const settings = campaign.optimizations?.bidSettings ?? {}
        if (settings.bidStrategy === 'RULE_BASED') throw new Error('Rule based bidding can only be changed in the Amazon Ads console')
        before = describe(current)
        after = describe(ch.bidding)
        // Keep whatever else Amazon holds here (audience adjustments, other placements).
        const others = (settings.bidAdjustments?.placementBidAdjustments ?? [])
          .filter((p: { placement: string }) => !PLACEMENTS.some(([name]) => name === p.placement))
        item.optimizations = { bidSettings: {
          ...settings, bidStrategy: ch.bidding.strategy,
          bidAdjustments: { ...settings.bidAdjustments, placementBidAdjustments: [
            ...others, ...PLACEMENTS.map(([placement, k]) => ({ placement, percentage: ch.bidding![k] })),
          ] },
        } }
      }
      if (ch.bid !== undefined) {
        before = (ch.kind === 'adGroup' ? entity.bid?.defaultBid : entity.bid?.bid) ?? 0
        const problem = bidProblem(Number(before), ch.bid, limits.maxBid ?? DEFAULT_MAX_BID, limits.confirmedLarge === true)
        if (problem) throw new Error(problem)
        item.bid = ch.kind === 'adGroup' ? { defaultBid: ch.bid } : { bid: ch.bid }
      }

      const data = await post(`update/${PLURAL[ch.kind]}`, { [PLURAL[ch.kind]]: [item] })
      if (!data.success?.length) {
        // deno-lint-ignore no-explicit-any
        const why = (data.error ?? []).flatMap((e: any) => e.errors ?? []).map((e: any) => e.message ?? e.code).join(' | ')
        throw new Error(`Amazon did not apply the change: ${why || 'no reason given'}`)
      }
      const label = ch.kind === 'campaign' ? '' : ch.kind === 'adGroup' ? `Ad group "${entity.name}"` : `Target "${toTarget(entity).label}"`
      return { campaignName: campaign.name, before: before as number | string, after, label }
    },
  }
}

// deno-lint-ignore no-explicit-any
function toCampaign(c: any): LiveCampaign {
  const budget = c.budgets?.find((b: { recurrenceTimePeriod?: string }) => b.recurrenceTimePeriod === 'DAILY')
  return {
    id: c.campaignId, globalId: c.globalCampaignId ?? '', name: c.name, state: c.state,
    delivery: c.status?.deliveryStatus ?? '', reasons: c.status?.deliveryReasons ?? [],
    budget: budget?.budgetValue?.monetaryBudgetValue?.monetaryBudget?.value ?? null,
    strategy: c.optimizations?.bidSettings?.bidStrategy ?? '',
    ...(Object.fromEntries(PLACEMENTS.map(([name, k]) => [k, c.optimizations?.bidSettings?.bidAdjustments?.placementBidAdjustments
      ?.find((p: { placement: string }) => p.placement === name)?.percentage ?? 0])) as Omit<Bidding, 'strategy'>),
    targeting: c.autoCreationSettings?.autoCreateTargets ? 'AUTO' : 'MANUAL',
    start: c.startDateTime ?? '', end: c.endDateTime ?? '',
  }
}

// deno-lint-ignore no-explicit-any
function toTarget(t: any): LiveTarget {
  const d = t.targetDetails ?? {}
  const label = d.keywordTarget?.keyword ?? d.productTarget?.product?.productId ??
    d.productCategoryTarget?.productCategoryRefinement?.productCategoryRefinement?.productCategoryId ??
    (d.themeTarget ? 'Automatic targeting' : t.targetType)
  const match = d.keywordTarget?.matchType ?? d.productTarget?.matchType ?? d.themeTarget?.matchType ?? t.targetType
  return {
    id: t.targetId, adGroupId: t.adGroupId ?? '', label: String(label), match: String(match),
    negative: !!t.negative, state: t.state, bid: t.bid?.bid ?? null,
  }
}
