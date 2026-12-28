import { withSupabase } from 'npm:@supabase/server@1'
import { testConnection } from '../_shared/amazon.ts'
import { loadCredentials } from '../_shared/credentials.ts'

// Secrets come in, go to Vault, and are never returned or logged.
export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    const userId = ctx.userClaims?.id
    if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 })
    const db = ctx.supabaseAdmin
    const fail = (error: string, status = 400) => Response.json({ error }, { status })
    try {
      const body = await req.json()
      const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

      if (body.action === 'save') {
        if (!['NA', 'EU', 'FE'].includes(body.region)) return fail('Choose a region')
        const { error } = await db.from('amazon_settings').upsert({
          user_id: userId, client_id: text(body.clientId, 200), region: body.region,
          profile_id: text(body.profileId, 50), updated_at: new Date().toISOString(),
        })
        if (error) throw error
        for (const [kind, value] of [['client_secret', body.clientSecret], ['refresh_token', body.refreshToken]]) {
          const secret = text(value, 4000)
          if (!secret) continue // blank means "keep the saved one"
          const { error } = await db.rpc('save_amazon_secret', { p_user_id: userId, p_kind: kind, p_value: secret })
          if (error) throw error
        }
        return Response.json({ ok: true })
      }

      if (body.action === 'clear') {
        const { error } = await db.rpc('clear_amazon_secrets', { p_user_id: userId })
        if (error) throw error
        return Response.json({ ok: true })
      }

      if (body.action === 'test') {
        const { credentials, missing } = await loadCredentials(db, userId)
        if (!credentials) return Response.json({ ok: false, message: `Still missing: ${missing.join(', ')}.` })
        // Read-only call: lists advertising profiles, changes nothing.
        return Response.json(await testConnection(credentials).catch((e) => ({ ok: false, message: e.message })))
      }
      return fail('Unknown action')
    } catch {
      console.error('settings failed') // no details: the request may hold secrets
      return fail('Could not complete the request', 500)
    }
  }),
}
