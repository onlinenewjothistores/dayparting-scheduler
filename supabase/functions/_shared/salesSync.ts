// Total sales from Seller Central (Selling Partner API, Sales API getOrderMetrics). Reads only.
// India stores use the Europe endpoint. Needs the role "Inventory and Order Tracking".
import { istNow } from './engine.ts'

// deno-lint-ignore no-explicit-any
type Db = any

export interface SpKey { clientId: string; clientSecret: string; refreshToken: string }

const HOST = 'https://sellingpartnerapi-eu.amazon.com'
const INDIA = 'A21TJRUUN4KGV'
const DAY_MS = 86_400_000
export const EVERY_MS = 55 * 60_000
/** Products asked in one 5-minute run. Amazon allows 15 at once, then one every 2 seconds. */
export const PRODUCTS_PER_RUN = 20

export async function spToken(key: SpKey, get: typeof fetch = fetch): Promise<string> {
  const res = await get('https://api.amazon.com/auth/o2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: key.refreshToken, client_id: key.clientId, client_secret: key.clientSecret }),
  })
  const body = await res.json().catch(() => ({}))
  // Only Amazon's short error code: never anything that was sent.
  if (!res.ok || !body.access_token) throw new Error(`Amazon refused the Seller Central key (${String(body.error ?? res.status).slice(0, 60)}).`)
  return body.access_token
}

/** Sales per India day from..to (both included), for the store or for one ASIN. */
export async function dailySales(token: string, from: string, to: string, asin = '', get: typeof fetch = fetch): Promise<Record<string, number>> {
  const end = new Date(Date.parse(to) + DAY_MS).toISOString().slice(0, 10)
  const query = new URLSearchParams({
    marketplaceIds: INDIA, interval: `${from}T00:00:00+05:30--${end}T00:00:00+05:30`,
    granularity: 'Day', granularityTimeZone: 'Asia/Kolkata', ...(asin ? { asin } : {}),
  })
  const res = await get(`${HOST}/sales/v1/orderMetrics?${query}`, { headers: { 'x-amz-access-token': token, 'user-agent': 'DaypartingScheduler/1.0' } })
  const body = await res.json().catch(() => ({}))
  if (res.status === 403) throw new Error('Amazon did not allow the sales figures. The app needs the role "Inventory and Order Tracking"; authorize it again after adding it.')
  if (res.status === 429) throw new Error('Amazon asked to slow down. It continues by itself.')
  if (!res.ok || !Array.isArray(body.payload)) throw new Error(`Amazon sales request failed (${res.status}). ${String(body.errors?.[0]?.message ?? '').slice(0, 200)}`)
  const out: Record<string, number> = {}
  for (const m of body.payload) {
    const start = Date.parse(String(m.interval).split('--')[0])
    const amount = Number(m.totalSales?.amount)
    if (Number.isNaN(start) || !Number.isFinite(amount)) throw new Error('Amazon sent sales in an unexpected format.')
    out[istNow(new Date(start)).date] = amount
  }
  return out
}

interface Row { user_id: string; profile_id: string; client_id: string; requested_at: string | null; synced_at: string | null; products: Record<string, { at: string; days: Record<string, number> }> }

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function syncStore(db: Db, row: Row, now: Date, get: typeof fetch, pause: typeof wait): Promise<void> {
  const match = { user_id: row.user_id, profile_id: row.profile_id }
  const save = async (values: object) => {
    const { error } = await db.from('sp_sales').update(values).match(match)
    if (error) throw error
  }
  const age = (iso: string | null | undefined) => (iso ? now.getTime() - Date.parse(iso) : Infinity)
  const { data: report, error } = await db.from('term_reports').select('rows').match({ ...match, kind: 'products' }).maybeSingle()
  if (error) throw error
  const advertised = [...new Set(((report?.rows ?? []) as { value: string; spend: number }[])
    .filter((r) => r.spend > 0).map((r) => r.value.toUpperCase()).filter((a) => /^[A-Z0-9]{10}$/.test(a)))]
  const due = advertised.filter((a) => age(row.products[a]?.at) >= EVERY_MS)
    .sort((a, b) => (row.products[a]?.at ?? '').localeCompare(row.products[b]?.at ?? '')).slice(0, PRODUCTS_PER_RUN)
  const storeDue = age(row.requested_at) >= EVERY_MS
  // Nothing is asked while the key is failing, until the next hour.
  if (!storeDue && (!due.length || !row.synced_at || age(row.synced_at) >= EVERY_MS * 2)) return

  const products = { ...row.products }
  try {
    // Written first: if Amazon refuses, the next try is in an hour, not in 5 minutes.
    if (storeDue) await save({ requested_at: now.toISOString() })
    const { data: secrets, error: secretError } = await db.rpc('get_sp_secrets', { p_user_id: row.user_id, p_profile_id: row.profile_id })
    if (secretError) throw secretError
    const token = await spToken({ clientId: row.client_id, clientSecret: secrets.client_secret, refreshToken: secrets.refresh_token }, get)
    const to = istNow(now).date
    const from = new Date(Date.parse(to) - 13 * DAY_MS).toISOString().slice(0, 10)
    if (storeDue) await save({ days: await dailySales(token, from, to, '', get), synced_at: now.toISOString(), last_error: null })
    for (const [i, asin] of due.entries()) {
      if (i >= 10) await pause(2000)
      products[asin] = { at: now.toISOString(), days: await dailySales(token, from, to, asin, get) }
    }
    if (due.length) await save({ products })
  } catch (e) {
    await save({ products, last_error: String((e as Error).message ?? e).slice(0, 500) })
  }
}

/** Every store with a Seller Central key. One store's problem does not stop the others. */
export async function runSales(db: Db, now = new Date(), get: typeof fetch = fetch, pause: typeof wait = wait): Promise<void> {
  const { data: rows, error } = await db.from('sp_sales').select('user_id,profile_id,client_id,requested_at,synced_at,products').eq('has_key', true)
  if (error) throw error
  for (const row of rows as Row[]) {
    try { await syncStore(db, row, now, get, pause) }
    catch (e) { console.error('total sales sync failed:', (e as Error).message ?? e) }
  }
}
