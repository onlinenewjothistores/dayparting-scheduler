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
    }).eq('user_id', t.user_id).eq('campaign_id', t.campaign_id)
    if (e) throw e
  },
  async remove(t) {
    const { error } = await db.from('live_trial').delete().eq('user_id', t.user_id).eq('campaign_id', t.campaign_id)
    if (error) throw error
  },
  async log(t, ...entries) {
    const { error } = await db.from('activity_log').insert(entries.map((entry) => ({
      user_id: t.user_id, campaign_id: t.campaign_id, campaign_name: t.campaign_name,
      old_bid: entry.old ?? null, new_bid: entry.next ?? null, note: entry.note,
      status: entry.error ? 'failed' : 'success', error: entry.error ?? null,
    })))
    if (error) throw error
  },
})

const num = (v: unknown) => Number(v)

/** A run starts no new campaign after this long; the rest go first next time. */
export const TIME_BUDGET_MS = 90_000

type Connection = { profileId: string; amazon: Awaited<ReturnType<typeof connect>> }

/** One Amazon sign-in and one campaign list per user and run. */
async function open(db: Db, userId: string): Promise<Connection> {
  const { credentials, missing } = await loadCredentials(db, userId)
  if (!credentials) throw new Error(`Amazon connection is missing: ${missing.join(', ')}`)
  const amazon = await connect(credentials)
  let list: ReturnType<typeof amazon.campaigns> | undefined
  return { profileId: credentials.profileId, amazon: { ...amazon, campaigns: () => (list ??= amazon.campaigns()) } }
}

/** Runs the live campaigns of one user, or of every user, longest waiting first. Returns how many failed. */
export async function runLive(db: Db, userId?: string): Promise<number> {
  const started = Date.now()
  let q = db.from('live_trial').select('user_id, campaign_id')
  if (userId) q = q.eq('user_id', userId)
  const { data: rows, error } = await q.order('updated_at', { ascending: true })
  if (error) throw error
  const connections = new Map<string, Promise<Connection>>()
  let failed = 0
  for (const { user_id, campaign_id } of rows) {
    if (Date.now() - started > TIME_BUDGET_MS) break
    // Only one run at a time may work on a campaign.
    const now = new Date()
    const { data: claimed, error: claimError } = await db.from('live_trial')
      .update({ busy_until: new Date(now.getTime() + 120_000).toISOString() })
      .eq('user_id', user_id).eq('campaign_id', campaign_id).or(`busy_until.is.null,busy_until.lt.${now.toISOString()}`)
      .select('*, campaigns!inner(name, profile_id)')
    if (claimError) throw claimError
    const row = claimed?.[0]
    if (!row) continue
    const trial: Trial = { ...row, campaign_name: row.campaigns.name }
    try {
      const { data: list, error: listError } = await db.from('schedules').select('*').eq('campaign_id', campaign_id).eq('user_id', user_id)
      if (listError) throw listError
      const schedules = (list as Record<string, unknown>[]).map((s) => ({
        ...s, base_bid: num(s.base_bid), max_bid: num(s.max_bid), daily_budget: num(s.daily_budget), calendar: s.calendar ?? undefined,
      })) as unknown as Rules[]
      if (!connections.has(user_id)) connections.set(user_id, open(db, user_id))
      const { profileId, amazon } = await connections.get(user_id)!
      // With another profile the campaign cannot be read, so nothing could be put back.
      if (row.campaigns.profile_id !== profileId) throw new Error('Switch back to the profile of the live campaign')
      await runTrial(trial, schedules, amazon, store(db))
    } catch (e) {
      failed++
      const message = (e as Error).message.slice(0, 500)
      // updated_at moves so that a failing campaign does not stay first in line.
      await db.from('live_trial').update({ last_error: message, updated_at: new Date().toISOString() }).eq('user_id', user_id).eq('campaign_id', campaign_id)
      await store(db).log(trial, { note: 'LIVE run failed; will try again', error: message }).catch(() => {})
    } finally {
      await db.from('live_trial').update({ busy_until: null }).eq('user_id', user_id).eq('campaign_id', campaign_id)
    }
  }
  return failed
}

/** Switches live on for each campaign, matched by name to exactly one campaign on Amazon. */
export async function startTrials(db: Db, userId: string, campaignIds: string[], at = new Date()): Promise<{ started: number; problems: string[] }> {
  const today = istNow(at).date
  const { profileId, amazon } = await open(db, userId)
  let started = 0
  const problems: string[] = []
  for (const campaignId of campaignIds) {
    const { data: campaign, error } = await db.from('campaigns').select('id, name, profile_id').eq('id', campaignId).eq('user_id', userId).maybeSingle()
    if (error) throw error
    if (!campaign) { problems.push('Campaign not found'); continue }
    const refuse = (why: string) => problems.push(`${campaign.name}: ${why}`)
    const { data: running, error: runningError } = await db.from('schedules').select('id')
      .eq('campaign_id', campaignId).eq('user_id', userId).eq('state', 'active').lte('start_date', today).gte('end_date', today)
    if (runningError) throw runningError
    if (!running.length) { refuse('no schedule is running today'); continue }
    if (campaign.profile_id !== profileId) { refuse('belongs to another profile'); continue }
    const matches = (await amazon.campaigns()).filter((c) => c.name === campaign.name)
    if (matches.length !== 1) { refuse(matches.length ? 'two campaigns on Amazon have this name' : 'not found on Amazon'); continue }
    const { error: insertError } = await db.from('live_trial').insert({ user_id: userId, campaign_id: campaign.id, amazon_campaign_id: matches[0].id })
    if (insertError?.code === '23505') {
      const { error: again } = await db.from('live_trial').update({ wanted: true }).eq('user_id', userId).eq('campaign_id', campaign.id)
      if (again) throw again
    } else if (insertError) { refuse(insertError.message); continue }
    started++
  }
  return { started, problems }
}

/** Turns live on for ticked schedules whose start date has come. The tick is used once. */
export async function startDue(db: Db, at = new Date()): Promise<void> {
  const today = istNow(at).date
  const { data: due, error } = await db.from('schedules').select('id, user_id, campaign_id, hold, campaigns!inner(name)')
    .eq('auto_live', true).eq('state', 'active').lte('start_date', today).gte('end_date', today)
  if (error) throw error
  type Due = { id: string; user_id: string; campaign_id: string; hold?: boolean; campaigns: { name: string } }
  const rows = due as Due[]
  for (const userId of new Set(rows.map((r) => r.user_id))) {
    const mine = rows.filter((r) => r.user_id === userId)
    let problems: string[] = []
    let failed = ''
    try { problems = (await startTrials(db, userId, mine.map((r) => r.campaign_id), at)).problems }
    catch (e) { failed = (e as Error).message }
    const { data: trials, error: trialError } = await db.from('live_trial').select('campaign_id, wanted').eq('user_id', userId)
    if (trialError) throw trialError
    const live = new Set((trials as { campaign_id: string; wanted: boolean }[]).filter((t) => t.wanted).map((t) => t.campaign_id))
    for (const r of mine) {
      const why = failed || problems.find((p) => p.startsWith(`${r.campaigns.name}: `))?.slice(r.campaigns.name.length + 2) || 'Could not turn live on'
      // It was kept paused for this schedule: tell the live code, so that it switches it on at the on time.
      if (r.hold && live.has(r.campaign_id)) {
        const { error: heldError } = await db.from('live_trial').update({ paused_by_app: true }).eq('user_id', userId).eq('campaign_id', r.campaign_id)
        if (heldError) throw heldError
      }
      const { error: saveError } = await db.from('schedules')
        .update(live.has(r.campaign_id) ? { auto_live: false, auto_live_note: null, hold: false, hold_paused: false } : { auto_live_note: why.slice(0, 500) })
        .eq('id', r.id)
      if (saveError) throw saveError
    }
  }
}

/**
 * "Keep paused until the start date". Pauses the campaign while a ticked schedule has not started,
 * and switches it on again if the tick is removed. Only a campaign this app paused is switched on.
 */
export async function holdStep(db: Db, userId?: string, at = new Date()): Promise<void> {
  const today = istNow(at).date
  type Held = { id: string; user_id: string; campaign_id: string; state: string; start_date: string; end_date: string
    auto_live: boolean; hold: boolean; hold_paused: boolean; campaigns: { name: string; profile_id: string } }
  const found = new Map<string, Held>()
  for (const column of ['hold', 'hold_paused']) {
    let q = db.from('schedules').select('*, campaigns!inner(name, profile_id)').eq(column, true)
    if (userId) q = q.eq('user_id', userId)
    const { data, error } = await q
    if (error) throw error
    for (const s of data as Held[]) found.set(s.id, s)
  }
  const connections = new Map<string, Promise<Connection>>()
  for (const s of found.values()) {
    const save = async (values: object) => {
      const { error } = await db.from('schedules').update(values).eq('id', s.id)
      if (error) throw error
    }
    try {
      const wanted = s.hold && s.state === 'active' && s.start_date > today
      // On the start date a ticked schedule is taken over by startDue; it stays paused until then.
      const handover = s.hold && s.state === 'active' && s.auto_live && s.start_date <= today && s.end_date >= today
      if (handover || (!wanted && !s.hold_paused)) continue
      const { data: trials, error } = await db.from('live_trial').select('campaign_id').eq('user_id', s.user_id).eq('campaign_id', s.campaign_id)
      if (error) throw error
      // A live campaign is controlled by its running schedule.
      if (trials.length) { if (s.hold_paused) await save({ hold_paused: false }); continue }
      if (!connections.has(s.user_id)) connections.set(s.user_id, open(db, s.user_id))
      const { profileId, amazon } = await connections.get(s.user_id)!
      if (s.campaigns.profile_id !== profileId) throw new Error('Switch back to the profile of this campaign')
      const matches = (await amazon.campaigns()).filter((c) => c.name === s.campaigns.name)
      if (matches.length !== 1) throw new Error(matches.length ? 'two campaigns on Amazon have this name' : 'not found on Amazon')
      const campaign = matches[0]
      const turn = (state: 'ENABLED' | 'PAUSED') => amazon.change({ kind: 'campaign', id: campaign.id, campaignId: campaign.id, state })
      const who = { user_id: s.user_id, campaign_id: s.campaign_id, campaign_name: s.campaigns.name } as Trial
      if (wanted && campaign.state === 'ENABLED') {
        await save({ hold_paused: true }) // written down BEFORE Amazon is called
        await turn('PAUSED')
        await store(db).log(who, { note: 'LIVE: campaign paused until its start date' })
      } else if (!wanted) {
        if (campaign.state === 'PAUSED') {
          await turn('ENABLED')
          await store(db).log(who, { note: 'LIVE: campaign turned back on, no longer kept paused' })
        }
        await save({ hold_paused: false })
      }
      await save({ auto_live_note: null })
    } catch (e) {
      await save({ auto_live_note: String((e as Error).message).slice(0, 500) }).catch(() => {})
    }
  }
}
