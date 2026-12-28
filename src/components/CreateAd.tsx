import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { AdResult } from '../../supabase/functions/_shared/amazon.ts'
import { inr, today } from '../lib/format.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import Icon from './Icon.tsx'
import { Notice, useLoad } from './ui.tsx'

export default function CreateAd({ onCreated }: { onCreated?: () => void }) {
  const settings = useLoad(async () => {
    const { data } = await supabase.from('amazon_settings').select('client_id,profile_id,has_client_secret,has_refresh_token').maybeSingle()
    return !!(data?.client_id && data.profile_id && data.has_client_secret && data.has_refresh_token)
  })
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const connected = settings.data === true

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const get = (k: string) => String(f.get(k)).trim()
    const body = {
      name: get('name'), dailyBudget: Number(get('dailyBudget')), bid: Number(get('bid')),
      productId: get('productId'), productIdType: get('productIdType'), matchType: get('matchType'),
      startDate: get('startDate'), keywords: get('keywords').split(/[\n,]/).map((k) => k.trim()).filter(Boolean),
    }
    if (!confirm(`Create "${body.name}" on your REAL Amazon account?\nDaily budget ${inr(body.dailyBudget)}, bid ${inr(body.bid)}.\nIt is created paused, so it will not spend until you turn it on.`)) return
    setBusy(true); setMessage(undefined)
    try {
      const r = await callFunction<AdResult>('ads', body)
      setMessage(r.ok
        ? { kind: 'ok', text: `Created on Amazon, paused (campaign ID ${r.campaignId}). Check it in the Amazon Ads console, then turn it on there.` }
        : r.campaignId
          ? { kind: 'warn', text: `Campaign ${r.campaignId} was created (paused) but is incomplete. Finish it in the Amazon Ads console. ${r.errors.join(' ')}` }
          : { kind: 'error', text: `Nothing was created. ${r.errors.join(' ')}` })
      onCreated?.()
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message })
    }
    setBusy(false)
  }

  return (
    <section className="card mb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="card-title">Create campaign</h2>
          <p className="text-sm text-slate-500">Sponsored Products, manual targeting, India. Uses your Amazon Ads API access.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setOpen((o) => !o)}>
          {open ? 'Cancel' : <><Icon name="plus" className="size-4" /> Create campaign</>}
        </button>
      </div>
      {open && (
        <div className="mt-4">
          {settings.data === false && (
            <Notice kind="warn">Amazon is not connected yet. <Link className="font-medium underline" to="/settings">Add your API details in Settings</Link>.</Notice>
          )}
          {message && <Notice kind={message.kind}>{message.text}</Notice>}
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="lg:col-span-2"><span className="label">Campaign name</span><input className="input" name="name" maxLength={128} required /></label>
            <label><span className="label">Start date</span><input className="input" type="date" name="startDate" min={today()} defaultValue={today()} required /></label>
            <label><span className="label">Daily budget (₹)</span><input className="input" type="number" name="dailyBudget" step="0.01" min="0.01" defaultValue={500} required /></label>
            <label><span className="label">Default bid (₹)</span><input className="input" type="number" name="bid" step="0.01" min="0.01" defaultValue={10} required /></label>
            <div className="grid grid-cols-[6rem_1fr] gap-2">
              <label><span className="label">Product by</span><select className="input" name="productIdType"><option>SKU</option><option>ASIN</option></select></label>
              <label><span className="label">SKU / ASIN</span><input className="input" name="productId" required /></label>
            </div>
            <label className="sm:col-span-2"><span className="label">Keyword targeting (one per line)</span><textarea className="input" name="keywords" rows={4} required /></label>
            <label><span className="label">Match type</span><select className="input" name="matchType"><option value="EXACT">Exact</option><option value="PHRASE">Phrase</option><option value="BROAD">Broad</option></select></label>
            <div className="sm:col-span-2 lg:col-span-3">
              <button className="btn btn-primary" disabled={busy || !connected}>{busy ? 'Creating…' : 'Launch campaign (paused)'}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
