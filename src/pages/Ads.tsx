import { useState } from 'react'
import { Link } from 'react-router-dom'
import AmazonCampaigns from '../components/AmazonCampaigns.tsx'
import AddCampaign from '../components/AddCampaign.tsx'
import CreateAd from '../components/CreateAd.tsx'
import Icon from '../components/Icon.tsx'
import SyncAll from '../components/SyncAll.tsx'
import { Notice, PageHeader, useLoad } from '../components/ui.tsx'
import { loadCampaigns, loadReport, loadSchedules } from '../lib/data.ts'
import { acos, addDays, inr, pct, today } from '../lib/format.ts'
import { add, zero, type Totals } from '../lib/summary.ts'
import { currentSchedule } from '../lib/scheduleRows.ts'

export default function Ads() {
  const [adding, setAdding] = useState(false)
  const [search, setSearch] = useState('')
  const state = useLoad(async () => {
    const [campaigns, schedules, rows] = await Promise.all([loadCampaigns(), loadSchedules(), loadReport(addDays(today(), -30))])
    return { campaigns, schedules, rows }
  })
  const performance = new Map<string, Totals>()
  for (const r of state.data?.rows ?? []) {
    const t = performance.get(r.campaign_name) ?? zero()
    add(t, r)
    performance.set(r.campaign_name, t)
  }
  const list = (state.data?.campaigns ?? []).filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))

  return (
    <>
      <PageHeader title="Campaign manager" subtitle="Campaigns, bid schedules and the last 30 days of performance">
        <button className="btn btn-primary" onClick={() => setAdding((a) => !a)}>
          {adding ? 'Cancel' : <><Icon name="plus" className="size-4" /> Add existing campaign</>}
        </button>
      </PageHeader>
      <SyncAll onData={state.reload} />
      <AmazonCampaigns />
      <div id="create-campaign" className="scroll-mt-24"><CreateAd onCreated={state.reload} /></div>
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {adding && <AddCampaign onAdded={() => { setAdding(false); state.reload() }} />}
      <div className="card">
        <input className="input mb-3 max-w-xs" type="search" placeholder="Find a campaign" aria-label="Find a campaign"
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Campaign</th><th>Status</th><th>Default bid</th><th>Daily budget</th><th>Spend</th><th>Sales</th><th>ACOS</th><th>Bid schedule</th></tr></thead>
            <tbody>
              {list.map((c) => {
                const s = currentSchedule(state.data!.schedules, c.id, today())
                const t = performance.get(c.name)
                return (
                  <tr key={c.id}>
                    <td className="font-medium">{c.name}</td>
                    <td><span className={`badge ${c.status === 'enabled' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                      {c.status === 'enabled' ? '● Enabled' : '‖ Paused'}</span></td>
                    <td>{inr(c.bid)}</td><td>{inr(c.daily_budget)}</td>
                    <td>{inr(t?.spend)}</td><td>{inr(t?.sales)}</td><td>{pct(t ? acos(t.spend, t.sales) : null)}</td>
                    <td><Link className="font-medium text-brand hover:underline" to={`/schedule?campaign=${c.id}`}>
                      {s ? (s.state === 'active' ? 'Edit (active)' : `Edit (${s.state})`) : 'Set schedule'}</Link></td>
                  </tr>
                )
              })}
              {!list.length && <tr><td colSpan={8} className="py-8! text-center text-slate-500">
                {state.loading ? 'Loading…' : search ? 'No campaign matches.' : 'No campaigns yet. Add one, or upload a report on the Reports page.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
