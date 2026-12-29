import { withSupabase } from 'npm:@supabase/server@1'
import { connect, type Change } from '../_shared/amazonLive.ts'
import { loadCredentials } from '../_shared/credentials.ts'

// The signed-in user's existing Amazon campaigns: list, details, and one change at a time.
export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    const userId = ctx.userClaims?.id
    if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 })
    const db = ctx.supabaseAdmin
    const fail = (error: string, status = 400) => Response.json({ error }, { status })
    try {
      const body = await req.json()
      const id = (v: unknown) => (typeof v === 'string' && /^[\w.-]{1,80}$/.test(v) ? v : '')
      if (!['list', 'details', 'change'].includes(body.action)) return fail('Unknown action')

      const { credentials, missing } = await loadCredentials(db, userId)
      if (!credentials) return fail(`Add your Amazon API details in Settings first. Missing: ${missing.join(', ')}.`)
      const amazon = await connect(credentials)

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
        const done = await amazon.change(change)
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
