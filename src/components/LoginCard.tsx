import { useState, type FormEvent } from 'react'
import { loginProblem } from '../../supabase/functions/_shared/account.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { Notice, PasswordInput } from './ui.tsx'

/** Change your own username or password. */
export default function LoginCard() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [current, setCurrent] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const name = username.trim()
    const problem = password !== repeat ? 'The two new passwords do not match.' : loginProblem(name, password, current)
    if (problem) return setError(problem)
    setBusy(true); setError('')
    try {
      await callFunction('account', { username: name, password, currentPassword: current })
      alert(`Changed. Log in again${name ? ` as ${name.toLowerCase()}` : ''}${password ? ' with your new password' : ''}.`)
      await supabase.auth.signOut()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="card mt-4 max-w-xl space-y-4">
      <h2 className="card-title">Username and password</h2>
      {error && <Notice kind="error">{error}</Notice>}
      <label className="block"><span className="label">New username (leave blank to keep)</span>
        <input className="input" value={username} autoComplete="off" autoCapitalize="none" onChange={(e) => setUsername(e.target.value)} /></label>
      <label className="block"><span className="label">New password (leave blank to keep)</span>
        <PasswordInput aria-label="New password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <label className="block"><span className="label">Repeat new password</span>
        <PasswordInput aria-label="Repeat new password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} /></label>
      <label className="block"><span className="label">Current password</span>
        <PasswordInput aria-label="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change login'}</button>
    </form>
  )
}
