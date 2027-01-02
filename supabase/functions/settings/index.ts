import { withSupabase } from 'npm:@supabase/server@1'
import { testConnection } from '../_shared/amazon.ts'
import { loadCredentials } from '../_shared/credentials.ts'
import { dailySales, spToken } from '../_shared/salesSync.ts'
import { twoStepDone } from '../_shared/account.ts'

// Secrets come in, go to Vault, and are never returned or logged.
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
      // Seller Central key, for total sales. Saved for the profile in use.
      if (['sp-save', 'sp-clear', 'sp-test'].includes(body.action)) {
        const { data: s, error } = await db.from('amazon_settings').select('profile_id').eq('user_id', userId).maybeSingle()
        if (error) throw error
        if (!s?.profile_id) return fail('Choose a profile first')
        const store = { p_user_id: userId, p_profile_id: s.profile_id }
        if (body.action === 'sp-save') {
          const clientId = text(body.clientId, 200)
          if (!clientId) return fail('Enter the Client ID')
          const { error } = await db.rpc('save_sp_key', { ...store, p_client_id: clientId, p_secret: text(body.clientSecret, 4000), p_token: text(body.refreshToken, 4000) })
          if (error) throw error
          return Response.json({ ok: true })
        }
        if (body.action === 'sp-clear') {
          const { error } = await db.rpc('clear_sp_key', store)
          if (error) throw error
          return Response.json({ ok: true })
        }
        const { data: row, error: rowError } = await db.from('sp_sales').select('client_id,has_key').match({ user_id: userId, profile_id: s.profile_id }).maybeSingle()
        if (rowError) throw rowError
        if (!row?.has_key) return Response.json({ ok: false, message: 'Save the Client ID, Client Secret and Refresh Token first.' })
        const { data: secrets, error: secretError } = await db.rpc('get_sp_secrets', store)
        if (secretError) throw secretError
        // Read-only: asks for yesterday's sales.
        try {
          const token = await spToken({ clientId: row.client_id, clientSecret: secrets.client_secret, refreshToken: secrets.refresh_token })
          const day = new Date(Date.now() + 19_800_000 - 86_400_000).toISOString().slice(0, 10)
          const sales = (await dailySales(token, day, day))[day] ?? 0
          return Response.json({ ok: true, message: `Connected. Yesterday's total sales: ₹${Math.round(sales).toLocaleString('en-IN')}.` })
        } catch (e) {
          return Response.json({ ok: false, message: (e as Error).message })
        }
      }
      return fail('Unknown action')
    } catch {
      console.error('settings failed') // no details: the request may hold secrets
      return fail('Could not complete the request', 500)
    }
  }),
}
