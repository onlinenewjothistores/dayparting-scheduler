// Hourly copy of Amazon's performance report (last 14 days by hour). Reads from Amazon only.
// A report takes minutes, so one run asks for it and a later run collects it.
import { readReport, startReport } from './amazonReport.ts'
import { loadCredentials } from './credentials.ts'
import { istNow } from './engine.ts'

// deno-lint-ignore no-explicit-any
type Db = any

/** A little under an hour, so that a run every 5 minutes does not drift later each time. */
export const EVERY_MS = 55 * 60_000
/** A report still not ready after this long is given up. */
export const GIVE_UP_MS = 60 * 60_000

async function syncUser(db: Db, userId: string, now: Date): Promise<void> {
  const { credentials } = await loadCredentials(db, userId)
  if (!credentials) return
  const key = { user_id: userId, profile_id: credentials.profileId }
  const { data: row, error } = await db.from('report_sync').select('*')
    .eq('user_id', key.user_id).eq('profile_id', key.profile_id).maybeSingle()
  if (error) throw error
  const save = async (values: object) => {
    const { error } = await db.from('report_sync').upsert({ ...key, ...values }, { onConflict: 'user_id,profile_id' })
    if (error) throw error
  }
  const age = row?.requested_at ? now.getTime() - Date.parse(row.requested_at) : Infinity
  try {
    if (row?.report_id) {
      const report = await readReport(credentials, row.report_id, 'hourly')
      if (report.status === 'COMPLETED') {
        if (report.rows?.length) {
          const { error } = await db.rpc('import_report_for', { p_user_id: userId, p_profile_id: key.profile_id, p_rows: report.rows })
          if (error) throw error
        }
        await save({ report_id: null, synced_at: row.requested_at, last_error: null })
      } else if (report.status === 'FAILED') {
        await save({ report_id: null, last_error: `Amazon could not prepare the report: ${report.reason ?? 'no reason given'}`.slice(0, 500) })
      } else if (age >= GIVE_UP_MS) {
        await save({ report_id: null, last_error: 'Amazon took more than an hour to prepare the report' })
      }
    } else if (age >= EVERY_MS) {
      const today = istNow(now).date
      const from = new Date(Date.parse(today) - 13 * 86_400_000).toISOString().slice(0, 10)
      // Written first: if Amazon refuses, the next try is in an hour, not in 5 minutes.
      await save({ requested_at: now.toISOString() })
      await save({ report_id: await startReport(credentials, 'hourly', from, today), requested_at: now.toISOString(), last_error: null })
    }
  } catch (e) {
    // A report that cannot be read or saved is dropped once it is old, never retried for ever.
    await save({ last_error: String((e as Error).message ?? e).slice(0, 500), ...(age >= GIVE_UP_MS ? { report_id: null } : {}) })
  }
}

/** Every user with Amazon connected, for the profile in use. One user's problem does not stop the others. */
export async function runSync(db: Db, now = new Date()): Promise<void> {
  const { data: users, error } = await db.from('amazon_settings').select('user_id')
    .eq('has_client_secret', true).eq('has_refresh_token', true)
  if (error) throw error
  for (const { user_id } of users) {
    try { await syncUser(db, user_id, now) }
    catch (e) { console.error('report sync failed:', (e as Error).message ?? e) }
  }
}
