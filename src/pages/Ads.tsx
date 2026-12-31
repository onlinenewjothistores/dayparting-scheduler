import { useState } from 'react'
import { Link } from 'react-router-dom'
import AmazonCampaigns from '../components/AmazonCampaigns.tsx'
import AddCampaign from '../components/AddCampaign.tsx'
import CreateAd from '../components/CreateAd.tsx'
import Icon from '../components/Icon.tsx'
import SyncAll from '../components/SyncAll.tsx'
import { Notice, PageHeader, RefreshButton, useLoad } from '../components/ui.tsx'
import { loadCampaigns, loadReport, loadSchedules } from '../lib/data.ts'
import { acos, addDays, inr, pct, today } from '../lib/format.ts'
import { add, zero, type Totals } from '../lib/summary.ts'
import { currentSchedule } from '../lib/scheduleRows.ts'

export default function Ads() {
  const [adding, setAdding] = useState(false)
  const [search, setSearch] = useState('')
  const state = useLoad(async () => {
    const [campaigns, schedules, rows] = await Promise.all([loadCampaigns(), loadSchedules(), loadReport(addDays(today(), -13))])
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
      <PageHeader title="Campaign manager" subtitle="Campaigns, bid schedules and the last 14 days of performance">
        <RefreshButton busy={state.refreshing} onClick={state.reload} />
        <button className="btn btn-primary" onClick={() => setAdding((a) => !a)}>
          {adding ? 'Cancel' : <><Icon name="plus" className="size-4" /> Add existing campaign</>}
        </button>
      </PageHeader>
      <SyncAll onData={state.reload} />
      <AmazonCampaigns />
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {adding && <AddCampaign onAdded={() => { setAdding(false); state.reload() }} />}
      <div className="card">
        <h2 className="card-title">Campaigns saved in this app</h2>
        <p className="mb-3 text-sm text-slate-600">This box searches by name only. To search by campaign ID, use the box under "Campaigns on Amazon".</p>
        <input className="input mb-3 max-w-xs" type="search" placeholder="Search by name only" aria-label="Find a campaign"
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Campaign</th><th>Daily budget</th><th>Spend</th><th>Sales</th><th>ACOS</th><th>Bid schedule</th></tr></thead>
            <tbody>
              {list.map((c) => {
                const s = currentSchedule(state.data!.schedules, c.id, today())
                const t = performance.get(c.name)
                return (
                  <tr key={c.id}>
                    <td className="min-w-52 font-medium whitespace-normal wrap-anywhere">{c.name}</td>
                    <td>{inr(c.daily_budget)}</td>
                    <td>{inr(t?.spend)}</td><td>{inr(t?.sales)}</td><td>{pct(t ? acos(t.spend, t.sales) : null)}</td>
                    <td><Link className="font-medium text-brand hover:underline" to={`/schedule?campaign=${c.id}`}>
                      {s ? (s.state === 'active' ? 'Edit (active)' : `Edit (${s.state})`) : 'Set schedule'}</Link></td>
                  </tr>
                )
              })}
              {!list.length && <tr><td colSpan={6} className="py-8! text-center text-slate-500">
                {state.loading ? 'Loading…' : search ? 'No campaign matches.' : 'No campaigns yet. Add one, or upload a report on the Reports page.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      <div id="create-campaign" className="mt-4 scroll-mt-24"><CreateAd onCreated={state.reload} /></div>
    </>
  )
}
