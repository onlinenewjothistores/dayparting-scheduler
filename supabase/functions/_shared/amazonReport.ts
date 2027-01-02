// Amazon Ads Reporting API v1: campaign performance by day or by hour. Read only.
import { accessToken, API, headers, type Credentials } from './amazon.ts'

type Fetch = typeof fetch
export type Grain = 'daily' | 'hourly'
export interface PerfRow {
  date: string; hour: number | null; campaign_name: string
  impressions: number; clicks: number; spend: number; orders: number; sales: number
}

const FIELDS = ['campaign.id', 'campaign.name', 'budgetCurrency.value', 'metric.impressions', 'metric.clicks', 'metric.totalCost', 'metric.purchases', 'metric.sales']

async function call(c: Credentials, http: Fetch, token: string, path: string, body: object) {
  const res = await http(`${API[c.region]}/adsApi/v1/${path}`, {
    method: 'POST',
    headers: { 'Amazon-Ads-ClientId': c.clientId, Authorization: headers(c, token, false).Authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data)
    throw new Error(`Amazon refused the report request (${res.status}): ${data?.message ?? data?.code ?? 'unknown error'}`)
  // deno-lint-ignore no-explicit-any
  const failed = (data.error ?? []).flatMap((e: any) => e.errors ?? []).map((e: any) => e.message ?? e.code)
  if (failed.length) throw new Error(`Amazon refused the report: ${failed.join(' | ')}`)
  return data
}

/** Reports are addressed by advertiser account, which is looked up from the profile. */
async function accountId(c: Credentials, http: Fetch, token: string): Promise<string> {
  let nextToken: string | undefined
  for (let page = 0; page < 20; page++) {
    const data = await call(c, http, token, 'query/advertiserAccounts', nextToken ? { nextToken } : {})
    // deno-lint-ignore no-explicit-any
    const mine = (data.advertiserAccounts ?? []).find((a: any) => a.alternateIds?.some((i: any) => String(i.profileId) === c.profileId))
    if (mine) return mine.advertiserAccountId
    nextToken = data.nextToken
    if (!nextToken) break
  }
  throw new Error('Amazon did not list an advertiser account for this Profile ID')
}

export async function startReport(c: Credentials, grain: Grain, startDate: string, endDate: string, http: Fetch = fetch): Promise<string> {
  return create(c, ['date.value', ...(grain === 'hourly' ? ['hour.value'] : []), ...FIELDS], startDate, endDate, http)
}

/** Keyword, search term and product reports. Field IDs are from Amazon's reporting guides. */
export const TERMS = {
  keywords: ['targeting.value', 'targetingMatchType.value'],
  searchTerms: ['searchTerm.value', 'targeting.value'],
  // The first two are what is shown: ASIN and SKU. Amazon asks for the marketplace with the ASIN.
  products: ['advertisedProduct.id', 'advertisedProductSku.value', 'advertisedProductMarketplace.value'],
} as const
export type TermKind = keyof typeof TERMS
/** `by` is the match type of a keyword, the keyword a search term matched, or a product's SKU. */
export interface TermRow {
  campaign: string; value: string; by: string
  impressions: number; clicks: number; spend: number; orders: number; sales: number
  /** The same figures for each of the last two dates in the report, to show one day alone. */
  days?: Record<string, { impressions: number; clicks: number; spend: number; orders: number; sales: number }>
}

export const startTerms = (c: Credentials, kind: TermKind, startDate: string, endDate: string, http: Fetch = fetch) =>
  create(c, ['date.value', ...FIELDS, ...TERMS[kind]], startDate, endDate, http)

export async function readTerms(c: Credentials, reportId: string, kind: TermKind, http: Fetch = fetch):
  Promise<{ status: Status; reason?: string; rows?: TermRow[] }> {
  const { status, reason, raw } = await download(c, reportId, http)
  return raw ? { status, rows: toTerms(raw, kind) } : { status, reason }
}

/** All days added together: one row per campaign and keyword (or search term), highest spend first. */
export function toTerms(raw: Record<string, unknown>[], kind: TermKind): TermRow[] {
  const [valueField, byField] = TERMS[kind]
  if (raw.length && !raw.some((r) => r[valueField]))
    throw new Error(`Amazon sent a report row in an unexpected format: ${JSON.stringify(raw[0]).slice(0, 300)}`)
  const dateOf = (r: Record<string, unknown>) => String(r['date.value'] ?? '').slice(0, 10)
  const recent = new Set([...new Set(raw.map(dateOf))].sort().slice(-2))
  const out = new Map<string, TermRow>()
  for (const r of raw) {
    const campaign = String(r['campaign.name'] ?? ''), value = String(r[valueField] ?? ''), by = String(r[byField] ?? '')
    if (!value) continue
    const key = JSON.stringify([campaign, value, by])
    const row = out.get(key) ?? { campaign, value, by, impressions: 0, clicks: 0, spend: 0, orders: 0, sales: 0 }
    const n = (field: string) => Number(r[`metric.${field}`] ?? 0) || 0
    const addTo = (t: Omit<TermRow, 'campaign' | 'value' | 'by' | 'days'>) => {
      t.impressions += n('impressions'); t.clicks += n('clicks'); t.orders += n('purchases')
      t.spend = Math.round((t.spend + n('totalCost')) * 100) / 100
      t.sales = Math.round((t.sales + n('sales')) * 100) / 100
    }
    addTo(row)
    const date = dateOf(r)
    // A day with nothing on it is not kept, to keep the saved data small.
    if (recent.has(date) && (n('impressions') || n('clicks'))) addTo((row.days ??= {})[date] ??= { impressions: 0, clicks: 0, spend: 0, orders: 0, sales: 0 })
    out.set(key, row)
  }
  return [...out.values()].sort((a, b) => b.spend - a.spend || b.clicks - a.clicks)
}

async function create(c: Credentials, fields: string[], startDate: string, endDate: string, http: Fetch): Promise<string> {
  const token = await accessToken(c, http)
  const data = await call(c, http, token, 'create/reports', {
    accessRequestedAccounts: [{ advertiserAccountId: await accountId(c, http, token) }],
    reports: [{
      format: 'GZIP_JSON',
      periods: [{ datePeriod: { startDate, endDate } }],
      query: { fields },
    }],
  })
  const id = data.success?.[0]?.report?.reportId
  if (!id) throw new Error('Amazon did not return a report ID')
  return id
}

export async function readReport(c: Credentials, reportId: string, grain: Grain, http: Fetch = fetch):
  Promise<{ status: Status; reason?: string; rows?: PerfRow[] }> {
  const { status, reason, raw } = await download(c, reportId, http)
  return raw ? { status, rows: toRows(raw, grain) } : { status, reason }
}

type Status = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED'
async function download(c: Credentials, reportId: string, http: Fetch):
  Promise<{ status: Status; reason?: string; raw?: Record<string, unknown>[] }> {
  const token = await accessToken(c, http)
  const data = await call(c, http, token, 'retrieve/reports', { reportIds: [reportId] })
  const report = data.success?.[0]?.report
  if (!report) throw new Error('Amazon could not find that report')
  if (report.status !== 'COMPLETED') return { status: report.status, reason: report.failureReason ?? report.failureCode }
  const raw: Record<string, unknown>[] = []
  for (const part of report.completedReportParts ?? []) {
    const res = await http(part.url)
    if (!res.ok || !res.body) throw new Error(`Could not download the report (${res.status})`)
    const text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text()
    for (const row of parseJson(text)) raw.push(row)
  }
  return { status: 'COMPLETED', raw }
}

/** A JSON array, or one JSON object per line. */
function parseJson(text: string): Record<string, unknown>[] {
  const t = text.trim()
  if (!t) return []
  if (t.startsWith('[')) return JSON.parse(t)
  return t.split('\n').map((line) => JSON.parse(line))
}

/** One row per date, hour and campaign name, which is how the app stores them. */
export function toRows(raw: Record<string, unknown>[], grain: Grain): PerfRow[] {
  const out = new Map<string, PerfRow>()
  for (const r of raw) {
    const date = String(r['date.value'] ?? '').slice(0, 10)
    const name = String(r['campaign.name'] ?? '')
    const hour = grain === 'hourly' ? parseInt(String(r['hour.value']), 10) : null
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name || (hour !== null && !(hour >= 0 && hour <= 23)))
      throw new Error(`Amazon sent a report row in an unexpected format: ${JSON.stringify(r).slice(0, 300)}`)
    const key = `${date}|${hour}|${name}`
    const row = out.get(key) ?? { date, hour, campaign_name: name, impressions: 0, clicks: 0, spend: 0, orders: 0, sales: 0 }
    const n = (field: string) => Number(r[`metric.${field}`] ?? 0) || 0
    row.impressions += n('impressions'); row.clicks += n('clicks'); row.orders += n('purchases')
    row.spend = Math.round((row.spend + n('totalCost')) * 100) / 100
    row.sales = Math.round((row.sales + n('sales')) * 100) / 100
    out.set(key, row)
  }
  return [...out.values()]
}
