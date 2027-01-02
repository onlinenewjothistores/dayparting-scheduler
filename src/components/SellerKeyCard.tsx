// The Seller Central (SP-API) key of the profile in use. With it, total sales for TACOS come by themselves.
import { useEffect, useState, type FormEvent } from 'react'
import { callFunction, supabase } from '../lib/supabase.ts'
import { Notice, PasswordInput, useLoad } from './ui.tsx'

export default function SellerKeyCard() {
  const state = useLoad(async () => {
    const { data, error } = await supabase.from('sp_sales').select('client_id,has_key').maybeSingle()
    if (error) throw new Error(error.message)
    return data as { client_id: string; has_key: boolean } | null
  })
  const [clientId, setClientId] = useState('')
  // Secrets are held only until submit; the server never sends them back.
  const [secret, setSecret] = useState('')
  const [token, setToken] = useState('')
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const [busy, setBusy] = useState(false)
  const saved = !!state.data?.has_key

  useEffect(() => { setClientId(state.data?.client_id ?? '') }, [state.data])

  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage(undefined)
    try { await action() } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }) }
    setBusy(false)
  }
  const test = async () => {
    const r = await callFunction<{ ok: boolean; message: string }>('settings', { action: 'sp-test' })
    setMessage({ kind: r.ok ? 'ok' : 'warn', text: r.message })
  }
  const save = (e: FormEvent) => {
    e.preventDefault()
    run(async () => {
      await callFunction('settings', { action: 'sp-save', clientId, clientSecret: secret, refreshToken: token })
      setSecret(''); setToken('')
      state.reload()
      await test()
    })
  }
  const clear = () => run(async () => {
    if (!confirm('Delete the Seller Central key of this profile?')) return
    await callFunction('settings', { action: 'sp-clear' })
    setMessage({ kind: 'ok', text: 'Key deleted. You can upload the Business Report again.' })
    state.reload()
  })

  const field = (label: string, value: string, set: (v: string) => void) => (
    <label className="block"><span className="label">{label} {saved && <span className="text-emerald-700">(saved)</span>}</span>
      <PasswordInput aria-label={`Seller Central ${label}`} autoComplete="new-password" value={value} onChange={(e) => set(e.target.value)}
        placeholder={saved ? 'Leave blank to keep the saved value' : ''} /></label>
  )

  return (
    <form onSubmit={save} className="card mt-4 max-w-xl space-y-3">
      <h2 className="card-title">Seller Central key (total sales)</h2>
      <p className="text-sm text-slate-600">For live TACOS, India stores. Saved for the profile in use. Needs the role “Inventory and Order Tracking”.</p>
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      <label className="block"><span className="label">Client ID</span>
        <input className="input" aria-label="Seller Central Client ID" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" /></label>
      {field('Client Secret', secret, setSecret)}
      {field('Refresh Token', token, setToken)}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy}>Save and test</button>
        {saved && <button type="button" className="btn" disabled={busy} onClick={() => run(test)}>Test</button>}
        {saved && <button type="button" className="btn btn-danger" disabled={busy} onClick={clear}>Delete key</button>}
      </div>
    </form>
  )
}
