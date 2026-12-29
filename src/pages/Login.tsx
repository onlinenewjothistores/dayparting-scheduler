import { useState, type FormEvent } from 'react'
import Icon from '../components/Icon.tsx'
import { Notice, PasswordInput, Powered } from '../components/ui.tsx'
import { supabase } from '../lib/supabase.ts'

export default function Login() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    // A plain username such as "Admin" signs in as admin@dayparting.local.
    const id = String(f.get('email')).trim()
    const email = id.includes('@') ? id : `${id.toLowerCase()}@dayparting.local`
    const { error } = await supabase.auth.signInWithPassword({ email, password: String(f.get('password')) })
    setError(error?.message ?? '')
    setBusy(false)
  }
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-navy-900 p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6! shadow-2xl">
        <div className="text-center">
          <span className="mb-3 inline-block rounded-lg bg-accent p-3 text-navy-900"><Icon name="schedule" className="size-7" /></span>
          <h1 className="text-xl font-semibold">Dayparting Scheduler</h1>
          <p className="text-sm text-slate-500">Sign in to continue</p>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        <label className="block"><span className="label">Username</span>
          <input className="input" name="email" type="text" autoCapitalize="none" autoComplete="username" required /></label>
        <label className="block"><span className="label">Password</span>
          <PasswordInput name="password" aria-label="Password" autoComplete="current-password" required /></label>
        <button className="btn btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Log in'}</button>
      </form>
      <Powered className="mt-6 text-slate-300" />
    </div>
  )
}
