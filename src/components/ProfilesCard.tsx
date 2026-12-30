import { useState, type FormEvent } from 'react'
import { loadProfiles, saveMeta, useProfile as switchTo, type Profile } from '../lib/profiles.ts'
import { Notice, useLoad } from './ui.tsx'

export default function ProfilesCard() {
  const state = useLoad(loadProfiles)
  const [name, setName] = useState('')
  const [id, setId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Profile>()

  // The page reloads afterwards so the top bar and every page agree.
  async function run(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action(); window.location.reload() } catch (e) { setError((e as Error).message); setBusy(false) }
  }

  const { profiles = [], current = '' } = state.data ?? {}
  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!/^\d{5,30}$/.test(id.trim())) return setError('A Profile ID is digits only.')
    const next: Profile = { id: id.trim(), name: name.trim() || id.trim() }
    run(async () => {
      await saveMeta({ profiles: [...profiles.filter((p) => p.id !== next.id), next] })
      if (!current) await switchTo(next.id)
    })
  }

  const rename = (e: FormEvent) => {
    e.preventDefault()
    const next = editing!.name.trim()
    if (!next) return setError('Enter a name.')
    run(() => saveMeta({ profiles: profiles.map((p) => (p.id === editing!.id ? { id: p.id, name: next } : p)) }))
  }

  return (
    <div className="card mt-4 max-w-xl space-y-3">
      <h2 className="card-title">Profiles</h2>
      <p className="text-sm text-slate-600">Add each Profile ID once, then switch from the top bar. All use the keys above. Each profile has its own saved data.</p>
      {(error || state.error) && <Notice kind="error">{error || state.error}</Notice>}
      <ul className="divide-y divide-[#e7e7e7] text-sm">
        {profiles.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
            {editing?.id === p.id ? (
              <form onSubmit={rename} className="flex flex-wrap items-center gap-2">
                <input className="input w-52!" autoFocus maxLength={40} aria-label={`Name for profile ${p.id}`} value={editing.name}
                  onChange={(e) => setEditing({ id: p.id, name: e.target.value })} />
                <button className="btn btn-primary" disabled={busy}>Save name</button>
                <button type="button" className="btn" onClick={() => setEditing(undefined)}>Cancel</button>
              </form>
            ) : (
              <>
                <b>{p.name}</b> <span className="text-slate-500">{p.id}</span>
                <button type="button" className="font-medium text-brand hover:underline" disabled={busy}
                  aria-label={`Rename ${p.name}`} onClick={() => setEditing(p)}>Rename</button>
              </>
            )}
            {p.id === current
              ? <span className="badge ml-auto bg-emerald-100 text-emerald-800">In use</span>
              : <span className="ml-auto flex gap-2">
                  <button type="button" className="btn" disabled={busy} onClick={() => run(() => switchTo(p.id))}>Use</button>
                  <button type="button" className="btn btn-danger" disabled={busy}
                    onClick={() => run(() => saveMeta({ profiles: profiles.filter((x) => x.id !== p.id) }))}>Remove</button>
                </span>}
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <label className="block"><span className="label">Name</span>
          <input className="input" value={name} maxLength={40} placeholder="American Traveller" onChange={(e) => setName(e.target.value)} /></label>
        <label className="block"><span className="label">Profile ID</span>
          <input className="input" value={id} inputMode="numeric" autoComplete="off" onChange={(e) => setId(e.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy || !state.data}>Add profile</button>
      </form>
    </div>
  )
}
