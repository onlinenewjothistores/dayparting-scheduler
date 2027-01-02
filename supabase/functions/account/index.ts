import { createClient } from 'npm:@supabase/supabase-js@2'
import { withSupabase } from 'npm:@supabase/server@1'
import { LOGIN_DOMAIN, loginProblem, passwordTooNew, twoStepDone } from '../_shared/account.ts'

// Changes the signed-in user's own username or password, after checking the current password.
// Passwords are never logged or returned.
export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    const userId = ctx.userClaims?.id
    if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 })
    if (!twoStepDone(ctx.jwtClaims)) return Response.json({ error: 'Enter your two-step login code first.' }, { status: 403 })
    const fail = (error: string, status = 400) => Response.json({ error }, { status })
    try {
      const body = await req.json()
      const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '')
      const username = text(body.username).trim().toLowerCase()
      const password = text(body.password)
      const current = text(body.currentPassword)
      const { data: me, error } = await ctx.supabaseAdmin.auth.admin.getUserById(userId)
      if (error || !me.user?.email) throw error ?? new Error('no user')
      const problem = loginProblem(username, password, current, me.user.email.split('@')[0])
      if (problem) return fail(problem)
      if (password && passwordTooNew(me.user.app_metadata?.password_changed_at))
        return fail('The password was changed less than 24 hours ago. Try again tomorrow.')
      // A separate client, so checking the password does not touch the admin client's session.
      const check = createClient(Deno.env.get('SUPABASE_URL')!, req.headers.get('apikey') ?? '', {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const signIn = await check.auth.signInWithPassword({ email: me.user.email, password: current })
      if (signIn.error) return fail('Current password is wrong.')
      if (password) {
        const used = await ctx.supabaseAdmin.rpc('password_used', { p_user_id: userId, p_password: password })
        if (used.error) throw used.error
        if (used.data) return fail('You have used this password before. Choose a new one.')
        const kept = await ctx.supabaseAdmin.rpc('remember_password', { p_user_id: userId, p_password: current })
        if (kept.error) throw kept.error
      }

      const { error: updateError } = await ctx.supabaseAdmin.auth.admin.updateUserById(userId, {
        ...(username ? { email: `${username}@${LOGIN_DOMAIN}`, email_confirm: true } : {}),
        // The date lives in app_metadata, which users cannot edit themselves.
        ...(password ? { password, app_metadata: { password_changed_at: new Date().toISOString() } } : {}),
      })
      if (updateError) return fail(updateError.message)
      if (password) {
        const kept = await ctx.supabaseAdmin.rpc('remember_password', { p_user_id: userId, p_password: password })
        if (kept.error) console.error('new password not added to history') // the change itself worked
      }
      return Response.json({ ok: true })
    } catch {
      console.error('account change failed') // no details: the request holds passwords
      return fail('Could not change your login', 500)
    }
  }),
}
