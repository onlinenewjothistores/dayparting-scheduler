import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase.ts'
import { Notice, PasswordInput } from './ui.tsx'

/** Reset your own password while signed in. "Repeat" guards against locking yourself out with a typo. */
export default function LoginCard() {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (password.length < 8) return setError('The new password needs at least 8 characters.')
    if (password !== repeat) return setError('The two passwords do not match.')
    setBusy(true); setError('')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) { setError(error.message); setBusy(false); return }
    alert('Password changed. Log in again with your new password.')
    await supabase.auth.signOut()
  }

  return (
    <form onSubmit={submit} className="card mt-4 max-w-xl space-y-4">
      <h2 className="card-title">Reset password</h2>
      {error && <Notice kind="error">{error}</Notice>}
      <label className="block"><span className="label">New password</span>
        <PasswordInput aria-label="New password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <label className="block"><span className="label">Repeat new password</span>
        <PasswordInput aria-label="Repeat new password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} /></label>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Reset password'}</button>
    </form>
  )
}
