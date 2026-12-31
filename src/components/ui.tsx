import { useCallback, useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import Icon from './Icon.tsx'

export const Powered = ({ className = '' }: { className?: string }) => (
  <p className={`text-xs ${className}`}>Powered by NEW JOTHI STORE LLP</p>
)

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'ok' | 'warn'; children: ReactNode }) {
  const tone = {
    info: 'border-blue-200 bg-blue-50 text-blue-900', error: 'border-red-200 bg-red-50 text-red-800',
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-900', warn: 'border-amber-200 bg-amber-50 text-amber-900',
  }[kind]
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`mb-4 rounded-lg border px-3 py-2 text-sm ${tone}`}>{children}</div>
}

/** Password input with an eye button that shows or hides what was typed. */
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false)
  return (
    <span className="relative block">
      <input {...props} className="input pr-10!" type={show ? 'text' : 'password'} autoCapitalize="none" spellCheck={false} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute inset-y-0 right-0 flex cursor-pointer items-center px-3 text-slate-500 hover:text-slate-800">
        <Icon name={show ? 'eyeOff' : 'eye'} className="size-4" />
      </button>
    </span>
  )
}

export const Spinner = ({ className = 'size-4' }: { className?: string }) => (
  <span aria-hidden className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent ${className}`} />
)

/** Grey blocks that pulse while cards are being loaded. */
export function Skeleton({ cards = 2, label = 'Loading…' }: { cards?: number; label?: string }) {
  return (
    <div role="status" className="space-y-3">
      <p className="flex items-center gap-2 text-sm text-slate-500"><Spinner className="size-4 text-brand" />{label}</p>
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="card animate-pulse space-y-3">
          <div className="h-4 w-2/3 rounded bg-slate-200" />
          <div className="h-3 w-1/2 rounded bg-slate-200" />
          <div className="h-3 w-1/3 rounded bg-slate-100" />
        </div>
      ))}
    </div>
  )
}

export function RefreshButton({ busy, onClick, label = 'Refresh' }: { busy: boolean; onClick: () => void; label?: string }) {
  return (
    <button type="button" className="btn" disabled={busy} aria-busy={busy} onClick={onClick}>
      {busy ? <Spinner className="size-3.5 text-brand" /> : <span aria-hidden>↻</span>}
      {busy ? 'Refreshing…' : label}
    </button>
  )
}

/** Load data, with loading/error state and a reload(). */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => {
    let live = true
    setRefreshing(true)
    // A reload shows its spinner long enough to be seen.
    const seen = new Promise((done) => setTimeout(done, tick ? 400 : 0))
    load().then((d) => live && (setData(d), setError(''))).catch((e) => live && setError(e.message))
      .finally(() => seen.then(() => live && setRefreshing(false)))
    return () => { live = false }
  }, [...deps, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, reload, refreshing, loading: data === undefined && !error }
}
