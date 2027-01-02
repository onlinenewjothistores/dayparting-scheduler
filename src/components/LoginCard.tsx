import { useState, type FormEvent } from 'react'
import { loginProblem, PASSWORD_RULE } from '../../supabase/functions/_shared/account.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { Notice, PasswordInput } from './ui.tsx'

/** Reset your own password while signed in. "Repeat" guards against locking yourself out with a typo. */
export default function LoginCard({ username = '' }: { username?: string }) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [current, setCurrent] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!password) return setError('Enter a new password.')
    const problem = password !== repeat ? 'The two passwords do not match.' : loginProblem('', password, current, username)
    if (problem) return setError(problem)
    setBusy(true); setError('')
    try {
      // The server checks the current password before changing it.
      await callFunction('account', { password, currentPassword: current })
    } catch (err) {
      setError((err as Error).message); setBusy(false); return
    }
    alert('Password changed. Log in again with your new password.')
    await supabase.auth.signOut()
  }

  return (
    <form onSubmit={submit} className="card mt-4 max-w-xl space-y-4">
      <h2 className="card-title">Reset password</h2>
      <p className="text-sm text-slate-500">{PASSWORD_RULE}</p>
      {error && <Notice kind="error">{error}</Notice>}
      <label className="block"><span className="label">New password</span>
        <PasswordInput aria-label="New password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <label className="block"><span className="label">Repeat new password</span>
        <PasswordInput aria-label="Repeat new password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} /></label>
      <label className="block"><span className="label">Current password</span>
        <PasswordInput aria-label="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Reset password'}</button>
    </form>
  )
}
