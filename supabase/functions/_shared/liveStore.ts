// Database side of the live trial (service role).
import { connect } from './amazonLive.ts'
import { loadCredentials } from './credentials.ts'
import { istNow } from './engine.ts'
import { runTrial, type LiveStore, type Rules, type Trial } from './live.ts'

// deno-lint-ignore no-explicit-any
type Db = any

const store = (db: Db): LiveStore => ({
  async save(t, error) {
    const { error: e } = await db.from('live_trial').update({
      paused_by_app: t.paused_by_app, items: t.items, last_error: error, updated_at: new Date().toISOString(),
    }).eq('user_id', t.user_id)
    if (e) throw e
  },
  async remove(t) {
    const { error } = await db.from('live_trial').delete().eq('user_id', t.user_id)
    if (error) throw error
  },
  async log(t, entry) {
    const { error } = await db.from('activity_log').insert({
      user_id: t.user_id, campaign_id: t.campaign_id, campaign_name: t.campaign_name,
      old_bid: entry.old ?? null, new_bid: entry.next ?? null, note: entry.note,
      status: entry.error ? 'failed' : 'success', error: entry.error ?? null,
    })
    if (error) throw error
  },
})

const num = (v: unknown) => Number(v)

/** Runs the trial of one user, or of every user. Returns how many could not finish. */
export async function runLive(db: Db, userId?: string): Promise<number> {
  let q = db.from('live_trial').select('user_id')
  if (userId) q = q.eq('user_id', userId)
  const { data: rows, error } = await q
  if (error) throw error
  let failed = 0
  for (const { user_id } of rows) {
    // Only one run at a time may work on a trial.
    const now = new Date()
    const { data: claimed, error: claimError } = await db.from('live_trial')
      .update({ busy_until: new Date(now.getTime() + 120_000).toISOString() })
      .eq('user_id', user_id).or(`busy_until.is.null,busy_until.lt.${now.toISOString()}`)
      .select('*, campaigns!inner(name, profile_id)')
    if (claimError) throw claimError
    const row = claimed?.[0]
    if (!row) continue
    const trial: Trial = { ...row, campaign_name: row.campaigns.name }
    try {
      const { data: list, error: listError } = await db.from('schedules').select('*').eq('campaign_id', row.campaign_id).eq('user_id', user_id)
      if (listError) throw listError
      const schedules = (list as Record<string, unknown>[]).map((s) => ({
        ...s, base_bid: num(s.base_bid), max_bid: num(s.max_bid), daily_budget: num(s.daily_budget), calendar: s.calendar ?? undefined,
      })) as unknown as Rules[]
      const { credentials, missing } = await loadCredentials(db, user_id)
      if (!credentials) throw new Error(`Amazon connection is missing: ${missing.join(', ')}`)
      // With another profile the campaign cannot be read, so nothing could be put back.
      if (row.campaigns.profile_id !== credentials.profileId) throw new Error('Switch back to the profile of the live campaign')
      await runTrial(trial, schedules, await connect(credentials), store(db))
    } catch (e) {
      failed++
      const message = (e as Error).message.slice(0, 500)
      await db.from('live_trial').update({ last_error: message }).eq('user_id', user_id)
      await store(db).log(trial, { note: 'LIVE run failed; will try again', error: message }).catch(() => {})
    } finally {
      await db.from('live_trial').update({ busy_until: null }).eq('user_id', user_id)
    }
  }
  return failed
}

/** Switches the trial on for one campaign, matched by name to exactly one campaign on Amazon. */
export async function startTrial(db: Db, userId: string, campaignId: string): Promise<string | null> {
  const { data: campaign, error } = await db.from('campaigns').select('id, name, profile_id').eq('id', campaignId).eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!campaign) return 'Campaign not found'
  const today = istNow().date
  const { data: running, error: runningError } = await db.from('schedules').select('id')
    .eq('campaign_id', campaignId).eq('user_id', userId).eq('state', 'active').lte('start_date', today).gte('end_date', today)
  if (runningError) throw runningError
  if (!running.length) return 'Save a schedule that is running today first'
  const { credentials, missing } = await loadCredentials(db, userId)
  if (!credentials) return `Amazon connection is missing: ${missing.join(', ')}`
  if (campaign.profile_id !== credentials.profileId) return 'This campaign belongs to another profile'
  const matches = (await (await connect(credentials)).campaigns()).filter((c) => c.name === campaign.name)
  if (matches.length !== 1) return matches.length ? 'Two campaigns on Amazon have this name' : 'No campaign with this name on Amazon'
  const { error: insertError } = await db.from('live_trial').insert({ user_id: userId, campaign_id: campaign.id, amazon_campaign_id: matches[0].id })
  if (insertError) return insertError.code === '23505' ? 'Another campaign is already live. Turn it off first.' : insertError.message
  return null
}
