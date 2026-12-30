import { useState } from 'react'
import { Link } from 'react-router-dom'
import { loadProfiles, useProfile as switchTo } from '../lib/profiles.ts'
import { useSyncBusy } from './SyncAll.tsx'
import { useLoad } from './ui.tsx'

/** Top bar dropdown. Switching reloads the page so nothing from the old profile stays on screen. */
export default function ProfileSwitcher() {
  const [busy, setBusy] = useState(false)
  const syncing = useSyncBusy()
  const state = useLoad(loadProfiles)
  if (!state.data) return null
  const { profiles, current } = state.data
  if (!profiles.length) return <Link to="/settings" className="text-xs text-white underline">Add profile ID</Link>
  return (
    <label className="flex items-center gap-1.5 text-xs text-slate-300">
      <span className="hidden sm:block">Profile</span>
      <select className="input w-auto max-w-28 py-1! text-[#0f1111] sm:max-w-44" value={current} disabled={busy || syncing}
        title={syncing ? 'Wait for Sync all to finish' : `Profile ID ${current}`}
        onChange={async (e) => {
          setBusy(true)
          try {
            await switchTo(e.target.value)
            window.location.reload()
          } catch (err) {
            alert(`Could not switch profile: ${(err as Error).message}`)
            setBusy(false)
          }
        }}>
        {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  )
}
