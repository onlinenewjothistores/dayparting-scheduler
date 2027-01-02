import LoginCard from '../components/LoginCard.tsx'
import ProfilesCard from '../components/ProfilesCard.tsx'
import SellerKeyCard from '../components/SellerKeyCard.tsx'
import { useEffect, useState, type FormEvent } from 'react'
import { Notice, PageHeader, RefreshButton, PasswordInput, useLoad } from '../components/ui.tsx'
import { callFunction, supabase } from '../lib/supabase.ts'

export default function Settings() {
  const settings = useLoad(async () => {
    const { data, error } = await supabase.from('amazon_settings').select('*').maybeSingle()
    if (error) throw new Error(error.message)
    return data
  })
  const [clientId, setClientId] = useState('')
  const [region, setRegion] = useState('EU')
  const [profileId, setProfileId] = useState('')
  // Secrets are held only until submit; the server never sends them back.
  const [clientSecret, setClientSecret] = useState('')
  const [refreshToken, setRefreshToken] = useState('')
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!settings.data) return
    setClientId(settings.data.client_id); setRegion(settings.data.region); setProfileId(settings.data.profile_id)
  }, [settings.data])

  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage(undefined)
    try { await action() } catch (e) { setMessage({ kind: 'error', text: (e as Error).message }) }
    setBusy(false)
  }

  const save = (e: FormEvent) => {
    e.preventDefault()
    run(async () => {
      await callFunction('settings', { action: 'save', clientId, region, profileId, clientSecret, refreshToken })
      setClientSecret(''); setRefreshToken('')
      setMessage({ kind: 'ok', text: 'Saved. Secrets are stored in Supabase Vault.' })
      settings.reload()
    })
  }
  const test = () => run(async () => {
    const r = await callFunction<{ ok: boolean; message: string }>('settings', { action: 'test' })
    setMessage({ kind: r.ok ? 'ok' : 'warn', text: r.message })
  })
  const clear = () => run(async () => {
    if (!confirm('Delete the saved Client Secret and Refresh Token?')) return
    await callFunction('settings', { action: 'clear' })
    setMessage({ kind: 'ok', text: 'Saved secrets deleted.' })
    settings.reload()
  })

  const secretField = (label: string, value: string, set: (v: string) => void, saved: boolean) => (
    <label className="block"><span className="label">{label} {saved && <span className="text-emerald-700">(saved)</span>}</span>
      <PasswordInput aria-label={label} autoComplete="new-password" value={value} onChange={(e) => set(e.target.value)}
        placeholder={saved ? 'Leave blank to keep the saved value' : ''} /></label>
  )

  return (
    <>
      <PageHeader title="Settings" subtitle="Amazon Ads connection">
        <RefreshButton busy={settings.refreshing} onClick={settings.reload} />
      </PageHeader>
      {settings.error && <Notice kind="error">{settings.error}</Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      <div className="grid items-start gap-4 xl:grid-cols-2">
      <form onSubmit={save} className="card max-w-xl space-y-4 xl:max-w-none">
        <h2 className="card-title">Amazon Ads credentials</h2>
        <p className="text-sm text-slate-600">Needed for Create ad. Test connection only reads your profile list.</p>
        <label className="block"><span className="label">Client ID</span><input className="input" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" /></label>
        {secretField('Client Secret', clientSecret, setClientSecret, !!settings.data?.has_client_secret)}
        {secretField('Refresh Token', refreshToken, setRefreshToken, !!settings.data?.has_refresh_token)}
        <label className="block"><span className="label">Region</span>
          <select className="input" value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="EU">Europe / India / Middle East (EU)</option>
            <option value="NA">North America (NA)</option>
            <option value="FE">Far East (FE)</option>
          </select></label>
        <label className="block"><span className="label">Profile ID</span><input className="input" inputMode="numeric" value={profileId} onChange={(e) => setProfileId(e.target.value)} autoComplete="off" /></label>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={busy}>Save</button>
          <button type="button" className="btn" disabled={busy} onClick={test}>Test connection</button>
          {(settings.data?.has_client_secret || settings.data?.has_refresh_token) &&
            <button type="button" className="btn btn-danger" disabled={busy} onClick={clear}>Delete secrets</button>}
        </div>
      </form>
      <div>
        <ProfilesCard />
        <SellerKeyCard />
        <LoginCard />
      </div>
      </div>
    </>
  )
}
