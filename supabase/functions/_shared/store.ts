import type { Job, Store } from './runner.ts'

// deno-lint-ignore no-explicit-any
export function supabaseStore(db: any): Store {
  return {
    async load(userId) {
      const jobs: Job[] = []
      for (let from = 0; ; from += 500) {
        let q = db.from('schedules')
          .select('*, campaigns!inner(name, bid, status, daily_budget, campaign_state(*))')
          .in('state', ['active', 'stopping']).order('id').range(from, from + 499)
        if (userId) q = q.eq('user_id', userId)
        const { data, error } = await q
        if (error) throw error
        for (const row of data) {
          const c = row.campaigns
          const snap = Array.isArray(c.campaign_state) ? c.campaign_state[0] : c.campaign_state
          jobs.push({
            schedule_id: row.id, user_id: row.user_id, campaign_id: row.campaign_id,
            campaign_name: c.name, updated_at: row.updated_at,
            rules: {
              start_date: row.start_date, end_date: row.end_date, days: row.days,
              base_bid: Number(row.base_bid), max_bid: Number(row.max_bid),
              daily_budget: Number(row.daily_budget), auto_off: row.auto_off,
              off_time: row.off_time, on_time: row.on_time, slots: row.slots, calendar: row.calendar ?? undefined, state: row.state,
            },
            live: { bid: Number(c.bid), status: c.status, daily_budget: Number(c.daily_budget) },
            snapshot: snap ? {
              original_bid: Number(snap.original_bid), original_status: snap.original_status,
              original_budget: Number(snap.original_budget), paused_by_app: snap.paused_by_app,
            } : null,
          })
        }
        if (data.length < 500) return jobs
      }
    },
    async apply(job, next, attempts) {
      const { data, error } = await db.rpc('apply_campaign_change', {
        p_schedule_id: job.schedule_id, p_schedule_updated_at: job.updated_at,
        p_expected_bid: job.live.bid, p_expected_status: job.live.status,
        p_bid: next.bid, p_status: next.status, p_budget: next.daily_budget,
        p_snapshot: next.snapshot, p_final_state: next.finalState, p_attempts: attempts,
      })
      if (error) throw error
      return data === true
    },
    async logFailure(job, newBid, message, attempts) {
      const { error } = await db.from('activity_log').insert({
        user_id: job.user_id, campaign_id: job.campaign_id, campaign_name: job.campaign_name,
        old_bid: job.live.bid, new_bid: newBid, note: 'Change failed; will retry next run',
        status: 'failed', error: message, attempts,
      })
      if (error) throw error
    },
  }
}
