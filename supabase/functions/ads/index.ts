import { withSupabase } from 'npm:@supabase/server@1'
import { createAd, validateAd, type AdInput } from '../_shared/amazon.ts'
import { loadCredentials } from '../_shared/credentials.ts'
import { istNow } from '../_shared/engine.ts'
import { twoStepDone } from '../_shared/account.ts'

// Creates a real Sponsored Products campaign (paused) for the signed-in user.
export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    const userId = ctx.userClaims?.id
    if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 })
    if (!twoStepDone(ctx.jwtClaims)) return Response.json({ error: 'Enter your two-step login code first.' }, { status: 403 })
    const db = ctx.supabaseAdmin
    const fail = (error: string, status = 400) => Response.json({ error }, { status })
    try {
      const body = await req.json()
      const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
      const list = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map((x) => text(x, 80)).filter(Boolean))]
      const input: AdInput = {
        name: text(body.name, 200), startDate: text(body.startDate, 10), endDate: text(body.endDate, 10),
        dailyBudget: Number(body.dailyBudget), targeting: body.targeting, bidStrategy: body.bidStrategy,
        topOfSearch: Number(body.topOfSearch), restOfSearch: Number(body.restOfSearch), productPages: Number(body.productPages),
        adGroupName: text(body.adGroupName, 128), bid: Number(body.bid),
        productIdType: body.productIdType, productIds: list(body.productIds),
        keywords: (Array.isArray(body.keywords) ? body.keywords : []).map((k: { text?: unknown; matchType?: unknown; bid?: unknown }) => ({
          text: text(k?.text, 80), matchType: k?.matchType, bid: Number(k?.bid),
        })),
        negativeKeywords: list(body.negativeKeywords), negativeMatchType: body.negativeMatchType,
      }
      const problems = validateAd(input, istNow().date)
      if (problems.length) return fail(problems.join(' '))

      const { credentials, missing } = await loadCredentials(db, userId)
      if (!credentials) return fail(`Add your Amazon API details in Settings first. Missing: ${missing.join(', ')}.`)
      const { data: existing } = await db.from('campaigns').select('id')
        .eq('user_id', userId).eq('profile_id', credentials.profileId).eq('name', input.name)
      if (existing?.length) return fail('A campaign with this name already exists.')

      const result = await createAd(credentials, input)
      if (result.campaignId) {
        await db.from('campaigns').insert({
          user_id: userId, name: input.name, status: 'paused', bid: input.bid, daily_budget: input.dailyBudget,
        })
      }
      await db.from('activity_log').insert({
        user_id: userId, campaign_name: input.name, new_bid: input.bid,
        note: result.campaignId
          ? `Created on Amazon, paused. Campaign ID ${result.campaignId}: ${result.ads} product(s), ${result.keywords} keyword(s), ${result.negatives} negative(s)`
          : 'Ad was not created on Amazon',
        status: result.ok ? 'success' : 'failed', error: result.errors.join(' | ').slice(0, 500) || null,
      })
      return Response.json(result)
    } catch (e) {
      const message = (e as Error).message ?? 'unknown error'
      console.error('ads failed:', message) // messages never contain secrets
      return fail(message.startsWith('Amazon') ? message : 'Could not create the ad. Check the Activity log and your Amazon console before retrying.', 502)
    }
  }),
}
