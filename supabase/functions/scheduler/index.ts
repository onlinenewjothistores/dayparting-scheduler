import { withSupabase } from 'npm:@supabase/server@1'
import { runLive, startTrial } from '../_shared/liveStore.ts'
import { runSchedules } from '../_shared/runner.ts'
import { supabaseStore } from '../_shared/store.ts'

// Cron calls with the secret key (all users). The app calls with the user's
// session (only that user's schedules): { "action": "run" | "stop", "scheduleId" }.
// Live trial (real Amazon changes, one campaign): "live-on" with campaignId, "live-off".
export default {
  fetch: withSupabase({ auth: ['user', 'secret'] }, async (req, ctx) => {
    const db = ctx.supabaseAdmin
    const store = supabaseStore(db)
    try {
      if (ctx.authMode === 'user') {
        const userId = ctx.userClaims?.id
        if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 })
        const body = await req.json().catch(() => ({}))
        if (body.action === 'stop') {
          // userId filter is essential: the admin client bypasses RLS.
          const { data, error } = await db.from('schedules').update({ state: 'stopping' })
            .eq('id', String(body.scheduleId)).eq('user_id', userId).eq('state', 'active').select('id')
          if (error) throw error
          if (!data.length) return Response.json({ error: 'No active schedule to stop' }, { status: 400 })
        }
        if (body.action === 'live-on') {
          // The person must say so each time; the website sends this only after its warning.
          if (body.acceptRisk !== true) return Response.json({ error: 'Confirm the warning first' }, { status: 400 })
          const problem = await startTrial(db, userId, String(body.campaignId))
          if (problem) return Response.json({ error: problem }, { status: 400 })
        }
        if (body.action === 'live-off') {
          const { error } = await db.from('live_trial').update({ wanted: false }).eq('user_id', userId)
          if (error) throw error
        }
        const result = await runSchedules(store, { userId })
        // A stop request must reach Amazon even before the schedule is marked stopped.
        const liveFailed = await runLive(db, userId)
        return Response.json({ ...result, failures: result.failures + liveFailed })
      }

      const { data: bucket, error: claimError } = await db.rpc('claim_scheduler_run')
      if (claimError) throw claimError
      if (!bucket) return Response.json({ skipped: 'This 5-minute window already ran' })
      try {
        const result = await runSchedules(store)
        result.failures += await runLive(db)
        await db.from('scheduler_runs').update({ ...result, finished_at: new Date().toISOString() }).eq('bucket', bucket)
        return Response.json(result)
      } catch (e) {
        await db.from('scheduler_runs').update({ error: String((e as Error).message ?? e) }).eq('bucket', bucket)
        throw e
      }
    } catch (e) {
      console.error('scheduler failed:', (e as Error).message ?? e)
      return Response.json({ error: 'Scheduler run failed. See the function logs.' }, { status: 500 })
    }
  }),
}
