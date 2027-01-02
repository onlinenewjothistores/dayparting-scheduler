import { withSupabase } from 'npm:@supabase/server@1'
import { connect, type Change } from '../_shared/amazonLive.ts'
import { readReport, readTerms, startReport, startTerms, TERMS, type TermKind } from '../_shared/amazonReport.ts'
import { DEFAULT_MAX_BID } from '../_shared/limits.ts'
import { loadCredentials } from '../_shared/credentials.ts'
import { istNow } from '../_shared/engine.ts'
import { twoStepDone } from '../_shared/account.ts'

// The signed-in user's existing Amazon campaigns: list, details, and one change at a time.
export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    const userId = ctx.userClaims?.id
    if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 })
    if (!twoStepDone(ctx.jwtClaims)) return Response.json({ error: 'Enter your two-step login code first.' }, { status: 403 })
    const db = ctx.supabaseAdmin
    const fail = (error: string, status = 400) => Response.json({ error }, { status })
    try {
      const body = await req.json()
      const id = (v: unknown) => (typeof v === 'string' && /^[\w.-]{1,80}$/.test(v) ? v : '')
      if (!['list', 'details', 'change', 'sync', 'report-start', 'report-status', 'terms-start', 'terms-check'].includes(body.action)) return fail('Unknown action')

      const { credentials, missing } = await loadCredentials(db, userId)
      if (!credentials) return fail(`Add your Amazon API details in Settings first. Missing: ${missing.join(', ')}.`)

      // Amazon prepares one report at a time, so Sync all and the hourly sync share it.
      const waiting = async () => {
        const { data } = await db.from('report_sync').select('report_id, requested_at')
          .eq('user_id', userId).eq('profile_id', credentials.profileId).maybeSingle()
        return data?.report_id && Date.now() - Date.parse(data.requested_at) < 60 * 60_000 ? String(data.report_id) : ''
      }

      if (body.action === 'report-start' || body.action === 'report-status') {
        const grain = body.grain === 'hourly' ? 'hourly' : 'daily'
        if (body.action === 'report-status') {
          if (!id(body.reportId)) return fail('Missing report')
          return Response.json(await readReport(credentials, id(body.reportId), grain))
        }
        // Hourly data is kept by Amazon for 14 days. Older days come as daily totals,
        // so no date is ever counted twice.
        const today = istNow().date
        const back = (days: number) => new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10)
        const [from, to] = grain === 'hourly' ? [back(13), today] : [back(59), back(14)]
        const shared = grain === 'hourly' ? await waiting() : ''
        if (shared) return Response.json({ reportId: shared })
        const reportId = await startReport(credentials, grain, from, to)
        if (grain === 'hourly') await db.from('report_sync').upsert(
          { user_id: userId, profile_id: credentials.profileId, report_id: reportId, requested_at: new Date().toISOString() },
          { onConflict: 'user_id,profile_id' })
        return Response.json({ reportId })
      }

      // Keywords and search terms, asked for with a button. Reads from Amazon; saves only the figures.
      if (body.action === 'terms-start' || body.action === 'terms-check') {
        if (!Object.hasOwn(TERMS, body.kind)) return fail('Unknown report')
        const kind = body.kind as TermKind
        const key = { user_id: userId, profile_id: credentials.profileId, kind }
        const save = async (values: object) => {
          const { error } = await db.from('term_reports').upsert({ ...key, ...values }, { onConflict: 'user_id,profile_id,kind' })
          if (error) throw error
        }
        const { data: row, error } = await db.from('term_reports').select('report_id, requested_at').match(key).maybeSingle()
        if (error) throw error
        const old = !row?.requested_at || Date.now() - Date.parse(row.requested_at) >= 60 * 60_000

        if (body.action === 'terms-start') {
          if (row?.report_id && !old) return Response.json({ waiting: true })
          if (await waiting()) return fail('The hourly update is using Amazon right now. Try again in a few minutes.')
          const today = istNow().date
          const from = new Date(Date.parse(today) - 13 * 86_400_000).toISOString().slice(0, 10)
          await save({ report_id: await startTerms(credentials, kind, from, today), requested_at: new Date().toISOString(), last_error: null })
          return Response.json({ waiting: true })
        }
        if (!row?.report_id) return Response.json({ waiting: false })
        let report
        try {
          report = await readTerms(credentials, row.report_id, kind)
        } catch (e) {
          const message = (e as Error).message
          if (old || message.includes('unexpected format')) await save({ report_id: null, last_error: message.slice(0, 500) })
          throw e
        }
        if (report.status === 'COMPLETED') await save({ report_id: null, synced_at: row.requested_at, rows: report.rows!.slice(0, 5000), last_error: null })
        else if (report.status === 'FAILED') await save({ report_id: null, last_error: `Amazon could not prepare the report: ${report.reason ?? 'no reason given'}`.slice(0, 500) })
        else if (old) await save({ report_id: null, last_error: 'Amazon took more than an hour to prepare the report' })
        else return Response.json({ waiting: true })
        return Response.json({ waiting: false })
      }

      const amazon = await connect(credentials)

      if (body.action === 'sync') {
        // Copies campaigns into this app so they appear on every page. Nothing is sent to Amazon.
        const [live, bids] = await Promise.all([amazon.campaigns(), amazon.defaultBids()])
        const { data: existing, error } = await db.from('campaigns').select('id, name, schedules(state)')
          .eq('user_id', userId).eq('profile_id', credentials.profileId)
        if (error) throw error
        let added = 0, updated = 0
        for (const c of live) {
          const values = {
            status: c.state === 'ENABLED' ? 'enabled' : 'paused',
            ...(bids.has(c.id) ? { bid: bids.get(c.id) } : {}),
            ...(c.budget ? { daily_budget: c.budget } : {}),
          }
          // deno-lint-ignore no-explicit-any
          const mine = existing.find((e: any) => e.name === c.name)
          if (!mine) {
            const { error } = await db.from('campaigns').insert({ user_id: userId, profile_id: credentials.profileId, name: c.name.slice(0, 200), ...values })
            if (error && error.code !== '23505') throw error
            added++
          } else if (![mine.schedules].flat().filter(Boolean).length) {
            // A campaign with a schedule keeps the values that schedule is working from.
            const { error } = await db.from('campaigns').update(values).eq('id', mine.id)
            if (error) throw error
            updated++
          }
        }
        return Response.json({ total: live.length, added, updated })
      }

      if (body.action === 'list') return Response.json({ campaigns: await amazon.campaigns() })
      const campaignId = id(body.campaignId)
      if (!campaignId) return fail('Missing campaign')
      if (body.action === 'details') return Response.json(await amazon.details(campaignId))

      if (!['campaign', 'adGroup', 'target'].includes(body.kind) || !id(body.id)) return fail('Unknown item')
      const change: Change = {
        kind: body.kind, id: id(body.id), campaignId,
        ...(body.state !== undefined ? { state: body.state } : {}),
        ...(body.budget !== undefined ? { budget: Number(body.budget) } : {}),
        ...(body.bid !== undefined ? { bid: Number(body.bid) } : {}),
        ...(body.bidding !== undefined ? { bidding: {
          strategy: String(body.bidding?.strategy), topOfSearch: Number(body.bidding?.topOfSearch),
          restOfSearch: Number(body.bidding?.restOfSearch), productPages: Number(body.bidding?.productPages),
        } } : {}),
      }
      const name = String(body.campaignName ?? '').slice(0, 200) || campaignId
      try {
        // The maximum is read from the signed-in user's account, not from this request.
        const { data: me, error: meError } = await db.auth.admin.getUserById(userId)
        if (meError) throw meError
        const maxBid = Number(me.user?.user_metadata?.max_edit_bid) || DEFAULT_MAX_BID
        const done = await amazon.change(change, { maxBid, confirmedLarge: body.confirmLarge === true })
        const what = change.budget !== undefined ? 'Daily budget' : change.bid !== undefined ? 'Bid' : change.bidding ? 'Bidding' : 'State'
        const isBid = change.bid !== undefined
        const { error } = await db.from('activity_log').insert({
          user_id: userId, campaign_name: done.campaignName, status: 'success',
          old_bid: isBid ? done.before : null, new_bid: isBid ? done.after : null,
          note: `Changed on Amazon by you. ${done.label ? `${done.label}: ` : ''}${what} ${done.before} -> ${done.after}`,
        })
        // The change is already live, so a logging problem is reported, not treated as failure.
        return Response.json({ ok: true, logged: !error })
      } catch (e) {
        const message = (e as Error).message
        await db.from('activity_log').insert({
          user_id: userId, campaign_name: name, status: 'failed', note: 'Change on Amazon failed', error: message.slice(0, 500),
        })
        return fail(message, 502)
      }
    } catch (e) {
      const message = (e as Error).message ?? 'unknown error'
      console.error('campaigns failed:', message) // messages never contain secrets
      return fail(message.startsWith('Amazon') ? message : 'Could not reach Amazon. Try again.', 502)
    }
  }),
}
