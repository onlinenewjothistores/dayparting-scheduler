import { withSupabase } from 'npm:@supabase/server@1'
import { runSync } from '../_shared/autoSync.ts'
import { runTerms } from '../_shared/autoTerms.ts'
import { holdStep, runLive, startDue, startTrials } from '../_shared/liveStore.ts'
import { runSales } from '../_shared/salesSync.ts'
import { runSchedules } from '../_shared/runner.ts'
import { supabaseStore } from '../_shared/store.ts'
import { twoStepDone } from '../_shared/account.ts'

// Cron calls with the secret key (all users). The app calls with the user's
// session (only that user's schedules): { "action": "run" | "stop", "scheduleId" }.
// Live (real Amazon changes): "live-on" with campaignIds, "live-off" for one campaignId or for all.
export default {
  fetch: withSupabase({ auth: ['user', 'secret'] }, async (req, ctx) => {
    const db = ctx.supabaseAdmin
    const store = supabaseStore(db)
    try {
      if (ctx.authMode === 'user') {
        const userId = ctx.userClaims?.id
        if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 })
        if (!twoStepDone(ctx.jwtClaims)) return Response.json({ error: 'Enter your two-step login code first.' }, { status: 403 })
        const body = await req.json().catch(() => ({}))
        if (body.action === 'stop') {
          // userId filter is essential: the admin client bypasses RLS.
          const { data, error } = await db.from('schedules').update({ state: 'stopping' })
            .eq('id', String(body.scheduleId)).eq('user_id', userId).eq('state', 'active').select('id')
          if (error) throw error
          if (!data.length) return Response.json({ error: 'No active schedule to stop' }, { status: 400 })
        }
        let problems: string[] = []
        if (body.action === 'live-on') {
          // The person must say so each time; the website sends this only after its warning.
          if (body.acceptRisk !== true) return Response.json({ error: 'Confirm the warning first' }, { status: 400 })
          const ids = [...new Set<string>([body.campaignIds ?? body.campaignId].flat().filter(Boolean).map(String))].slice(0, 200)
          const { started, problems: found } = await startTrials(db, userId, ids)
          if (!started) return Response.json({ error: found.join('; ') || 'Nothing to turn on' }, { status: 400 })
          problems = found
        }
        if (body.action === 'live-off') {
          // "All" means all of the profile selected on the website, never another store.
          let ids = body.campaignId ? [String(body.campaignId)] : []
          if (!body.campaignId) {
            const { data: selected, error: selectedError } = await db.from('amazon_settings').select('profile_id').eq('user_id', userId).maybeSingle()
            if (selectedError) throw selectedError
            const { data: own, error: ownError } = await db.from('campaigns').select('id').eq('user_id', userId).eq('profile_id', selected?.profile_id ?? '')
            if (ownError) throw ownError
            ids = (own as { id: string }[]).map((c) => c.id)
          }
          const { error } = await db.from('live_trial').update({ wanted: false }).eq('user_id', userId).in('campaign_id', ids)
          if (error) throw error
          // Turning live off also cancels "go live by itself", so nothing starts again unexpectedly.
          let pending = db.from('schedules').update({ auto_live: false, auto_live_note: null }).eq('user_id', userId).eq('auto_live', true)
          pending = pending.in('campaign_id', ids)
          const { error: pendingError } = await pending
          if (pendingError) throw pendingError
          let held = db.from('schedules').update({ hold: false }).eq('user_id', userId).eq('hold', true)
          held = held.in('campaign_id', ids)
          const { error: heldError } = await held
          if (heldError) throw heldError
        }
        const result = await runSchedules(store, { userId })
        await holdStep(db, userId).catch((e) => console.error('keep paused failed:', (e as Error).message ?? e))
        // A stop request must reach Amazon even before the schedule is marked stopped.
        const liveFailed = await runLive(db, userId)
        return Response.json({ ...result, failures: result.failures + liveFailed, problems })
      }

      const { data: bucket, error: claimError } = await db.rpc('claim_scheduler_run')
      if (claimError) throw claimError
      if (!bucket) return Response.json({ skipped: 'This 5-minute window already ran' })
      try {
        const result = await runSchedules(store)
        // A problem here must never stop the campaigns that are already live.
        await startDue(db).catch((e) => console.error('auto go-live failed:', (e as Error).message ?? e))
        await holdStep(db).catch((e) => console.error('keep paused failed:', (e as Error).message ?? e))
        result.failures += await runLive(db)
        await db.from('scheduler_runs').update({ ...result, finished_at: new Date().toISOString() }).eq('bucket', bucket)
        // After the bids, so a slow report never delays them. Its problems are kept in report_sync.
        await runSync(db).catch((e) => console.error('report sync failed:', (e as Error).message ?? e))
        await runSales(db).catch((e) => console.error('total sales sync failed:', (e as Error).message ?? e))
        // Last of all: the once-a-day keyword, search term and product reports.
        await runTerms(db).catch((e) => console.error('daily term reports failed:', (e as Error).message ?? e))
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
