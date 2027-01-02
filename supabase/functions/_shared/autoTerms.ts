// Daily copy of the products, keywords and search terms reports. Reads from Amazon only.
// One report at a time, and only when the hourly sync is not using Amazon.
import { readTerms, startTerms, type TermKind } from './amazonReport.ts'
import { loadCredentials } from './credentials.ts'
import { istNow } from './engine.ts'

// deno-lint-ignore no-explicit-any
type Db = any

const KINDS: TermKind[] = ['products', 'keywords', 'searchTerms']
/** From this time of the morning, India time. */
const FROM_HOUR = 3
const RETRY_MS = 2 * 60 * 60_000
const GIVE_UP_MS = 60 * 60_000

interface Row { kind: TermKind; report_id: string | null; requested_at: string | null; synced_at: string | null }

const dateOf = (iso: string | null) => (iso ? istNow(new Date(iso)).date : '')
const age = (iso: string | null, now: Date) => (iso ? now.getTime() - Date.parse(iso) : Infinity)

async function fetchFor(db: Db, userId: string, now: Date): Promise<void> {
  const { credentials } = await loadCredentials(db, userId)
  if (!credentials) return
  const key = { user_id: userId, profile_id: credentials.profileId }
  const { data, error } = await db.from('term_reports').select('kind, report_id, requested_at, synced_at').match(key)
  if (error) throw error
  const rows = data as Row[]
  const save = async (kind: TermKind, values: object) => {
    const { error } = await db.from('term_reports').upsert({ ...key, kind, ...values }, { onConflict: 'user_id,profile_id,kind' })
    if (error) throw error
  }

  // A report already asked for is collected first, whoever asked for it.
  const pending = rows.find((r) => r.report_id)
  if (pending) {
    const old = age(pending.requested_at, now) >= GIVE_UP_MS
    try {
      const report = await readTerms(credentials, pending.report_id!, pending.kind)
      if (report.status === 'COMPLETED') await save(pending.kind, { report_id: null, synced_at: pending.requested_at, rows: report.rows!.slice(0, 5000), last_error: null })
      else if (report.status === 'FAILED') await save(pending.kind, { report_id: null, last_error: `Amazon could not prepare the report: ${report.reason ?? 'no reason given'}`.slice(0, 500) })
      else if (old) await save(pending.kind, { report_id: null, last_error: 'Amazon took more than an hour to prepare the report' })
    } catch (e) {
      const message = String((e as Error).message ?? e).slice(0, 500)
      await save(pending.kind, { last_error: message, ...(old || message.includes('unexpected format') ? { report_id: null } : {}) })
    }
    return
  }

  const today = istNow(now)
  if (today.minutes < FROM_HOUR * 60) return
  const kind = KINDS.find((k) => {
    const r = rows.find((x) => x.kind === k)
    // Once a day; after a problem, tried again two hours later.
    return !r || (dateOf(r.synced_at) !== today.date && age(r.requested_at, now) >= RETRY_MS)
  })
  if (!kind) return
  const { data: hourly, error: hourlyError } = await db.from('report_sync').select('report_id, requested_at').match(key).maybeSingle()
  if (hourlyError) throw hourlyError
  // Not while the hourly report is being prepared, nor shortly before the next one is asked for.
  const since = age(hourly?.requested_at ?? null, now)
  if (hourly?.report_id || (since >= 30 * 60_000 && since < 55 * 60_000)) return
  const from = new Date(Date.parse(today.date) - 13 * 86_400_000).toISOString().slice(0, 10)
  // Written first: if Amazon refuses, the next try is in two hours, not in 5 minutes.
  await save(kind, { requested_at: now.toISOString() })
  try {
    await save(kind, { report_id: await startTerms(credentials, kind, from, today.date), requested_at: now.toISOString(), last_error: null })
  } catch (e) {
    await save(kind, { last_error: String((e as Error).message ?? e).slice(0, 500) })
  }
}

/** Every user with Amazon connected, for the profile in use. One user's problem does not stop the others. */
export async function runTerms(db: Db, now = new Date()): Promise<void> {
  const { data: users, error } = await db.from('amazon_settings').select('user_id')
    .eq('has_client_secret', true).eq('has_refresh_token', true)
  if (error) throw error
  for (const { user_id } of users) {
    try { await fetchFor(db, user_id, now) }
    catch (e) { console.error('daily term reports failed:', (e as Error).message ?? e) }
  }
}
