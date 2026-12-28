import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase.ts'
import { Notice } from './ui.tsx'

export default function AddCampaign({ onAdded }: { onAdded: (id: string) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true); setError('')
    const { data, error } = await supabase.from('campaigns').insert({
      name: String(f.get('name')).trim(), bid: Number(f.get('bid')),
      daily_budget: Number(f.get('budget')), status: String(f.get('status')),
    }).select('id').single()
    setBusy(false)
    if (error) return setError(error.code === '23505' ? 'A campaign with this name already exists.' : error.message)
    onAdded(data.id)
  }
  return (
    <form onSubmit={submit} className="card mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <label className="lg:col-span-2"><span className="label">Campaign name (same as in Amazon)</span><input className="input" name="name" maxLength={200} required /></label>
      <label><span className="label">Current bid (₹)</span><input className="input" name="bid" type="number" step="0.01" min="0.01" defaultValue={10} required /></label>
      <label><span className="label">Daily budget (₹)</span><input className="input" name="budget" type="number" step="0.01" min="0.01" defaultValue={500} required /></label>
      <label><span className="label">Status</span><select className="input" name="status"><option value="enabled">Enabled</option><option value="paused">Paused</option></select></label>
      {error && <div className="lg:col-span-5"><Notice kind="error">{error}</Notice></div>}
      <div className="lg:col-span-5"><button className="btn btn-primary" disabled={busy}>Save campaign</button></div>
    </form>
  )
}
