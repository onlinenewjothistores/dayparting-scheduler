// Scheduler loop, independent of the database client so it can be tested.
import { istNow, plan, validate, type CampaignLive, type ScheduleRules, type Snapshot } from './engine.ts'

export interface Job {
  schedule_id: string
  user_id: string
  campaign_id: string
  campaign_name: string
  updated_at: string
  rules: ScheduleRules & { state: 'active' | 'stopping' | 'stopped' | 'ended' }
  live: CampaignLive
  snapshot: Snapshot | null
}

export interface Store {
  /** Schedules that are active or stopping, optionally for one user. */
  load(userId?: string): Promise<Job[]>
  /** Atomic compare-and-set. Returns true if a change was logged. */
  apply(job: Job, next: NonNullable<ReturnType<typeof plan>>, attempts: number): Promise<boolean>
  logFailure(job: Job, newBid: number | null, error: string, attempts: number): Promise<void>
}

export interface RunResult { checked: number; changes: number; failures: number }

/**
 * A campaign may have several schedules with separate dates. Only one may act in a run:
 * a stop request, then one that has just ended, then the one for today. With none of
 * those, an upcoming one acts only to give back originals that are still held.
 */
export function onePerCampaign(jobs: Job[], today: string): Job[] {
  const rank = (j: Job) => {
    const { state, start_date, end_date } = j.rules
    if (state === 'stopping') return start_date <= today ? 0 : 3
    if (end_date < today) return 1
    if (start_date <= today) return 2
    return j.snapshot ? 4 : 5
  }
  const best = new Map<string, Job>()
  for (const j of jobs) {
    const held = best.get(j.campaign_id)
    if (!held || rank(j) < rank(held) || (rank(j) === rank(held) && j.rules.start_date < held.rules.start_date))
      best.set(j.campaign_id, j)
  }
  return [...best.values()].filter((j) => rank(j) < 5)
}

export async function runSchedules(
  store: Store,
  opts: { userId?: string; now?: Date; maxAttempts?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<RunResult> {
  const maxAttempts = opts.maxAttempts ?? 3
  const wait = opts.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = istNow(opts.now)
  const result: RunResult = { checked: 0, changes: 0, failures: 0 }

  for (let job of onePerCampaign(await store.load(opts.userId), now.date)) {
    result.checked++
    let lastError = ''
    let newBid: number | null = null
    let done = false
    // Never act on broken rules. Stopping and ended schedules still restore originals.
    if (job.rules.state === 'active' && now.date <= job.rules.end_date) {
      const problems = validate(job.rules)
      if (problems.length) {
        result.failures++
        await store.logFailure(job, null, `Schedule not applied: ${problems.join(' ')}`.slice(0, 500), 1).catch(() => {})
        continue
      }
    }
    for (let attempt = 1; attempt <= maxAttempts && !done; attempt++) {
      try {
        if (attempt > 1) {
          await wait(250 * 2 ** (attempt - 2))
          // Re-read: another run or the user may have changed it meanwhile.
          const fresh = (await store.load(job.user_id)).find((j) => j.schedule_id === job.schedule_id)
          if (!fresh) { done = true; break }
          job = fresh
        }
        const next = plan(job.rules, job.live, job.snapshot, now)
        if (next) {
          newBid = next.bid
          if (await store.apply(job, next, attempt)) result.changes++
        }
        done = true
      } catch (e) {
        lastError = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e)
      }
    }
    if (!done) {
      result.failures++
      // One failing log write must not stop the other campaigns.
      await store.logFailure(job, newBid, lastError.slice(0, 500), maxAttempts).catch(() => {})
    }
  }
  return result
}
