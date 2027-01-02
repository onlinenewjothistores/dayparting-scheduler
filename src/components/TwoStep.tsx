import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { supabase } from '../lib/supabase.ts'
import Icon from './Icon.tsx'
import { Notice, Powered, Spinner } from './ui.tsx'

type Step = { factorId: string; qr?: string; secret?: string }

/** Shows the app only after a 6-digit code from an authenticator app. The first time, it sets the app up. */
export default function TwoStep({ token, children }: { token: string; children: ReactNode }) {
  const [step, setStep] = useState<Step | 'done' | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const loading = useRef(false)

  async function load() {
    const level = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    if (level.error) throw level.error
    if (level.data.currentLevel === 'aal2') return setStep('done')
    const factors = await supabase.auth.mfa.listFactors()
    if (factors.error) throw factors.error
    const ready = factors.data.totp[0]
    if (ready) return setStep({ factorId: ready.id })
    // A set-up that was never finished blocks a new one, so remove it first.
    for (const f of factors.data.all.filter((f) => f.status === 'unverified')) await supabase.auth.mfa.unenroll({ factorId: f.id })
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Dayparting ${Date.now()}` })
    if (error) throw error
    setStep({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
  }

  useEffect(() => {
    if (step === 'done' || loading.current) return
    loading.current = true
    load().catch((e: Error) => setError(e.message)).finally(() => { loading.current = false })
  }, [token])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!step || step === 'done') return
    setBusy(true); setError('')
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: step.factorId, code: code.trim() })
    setBusy(false); setCode('')
    if (error) return setError(error.message)
    setStep('done')
  }

  if (step === 'done') return children
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-navy-900 p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6! shadow-2xl">
        <div className="text-center">
          <span className="mb-3 inline-block rounded-lg bg-accent p-3 text-navy-900"><Icon name="schedule" className="size-7" /></span>
          <h1 className="text-xl font-semibold">Two-step login</h1>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        {!step ? (!error && <p className="flex justify-center"><Spinner className="size-6 text-brand" /></p>) : (
          <>
            {step.qr ? (
              <div className="space-y-2 text-sm text-slate-600">
                <p>Set up once: open Google Authenticator (or a similar app) on your phone, add an account and scan this code.</p>
                <img src={step.qr} alt="QR code for your authenticator app" className="mx-auto size-44" />
                <p className="break-all text-xs">Cannot scan? Type this key in the app: <b>{step.secret}</b></p>
              </div>
            ) : <p className="text-sm text-slate-600">Enter the code shown in your authenticator app.</p>}
            <label className="block"><span className="label">6-digit code</span>
              <input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required autoFocus /></label>
            <button className="btn btn-primary w-full" disabled={busy}>{busy ? 'Checking…' : 'Verify'}</button>
          </>
        )}
        <button type="button" className="w-full cursor-pointer text-sm text-slate-500 underline" onClick={() => supabase.auth.signOut()}>Log out</button>
      </form>
      <Powered className="mt-6 text-slate-300" />
    </div>
  )
}
