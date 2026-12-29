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

/** Load data, with loading/error state and a reload(). */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    load().then((d) => live && (setData(d), setError(''))).catch((e) => live && setError(e.message))
    return () => { live = false }
  }, [...deps, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, reload, loading: data === undefined && !error }
}
