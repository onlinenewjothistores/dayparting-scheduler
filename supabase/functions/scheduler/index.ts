import { withSupabase } from 'npm:@supabase/server@1'
import { runSchedules } from '../_shared/runner.ts'
import { supabaseStore } from '../_shared/store.ts'

// Cron calls with the secret key (all users). The app calls with the user's
// session (only that user's schedules): { "action": "run" | "stop", "scheduleId" }.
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
        return Response.json(await runSchedules(store, { userId }))
      }

      const { data: bucket, error: claimError } = await db.rpc('claim_scheduler_run')
      if (claimError) throw claimError
      if (!bucket) return Response.json({ skipped: 'This 5-minute window already ran' })
      try {
        const result = await runSchedules(store)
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
