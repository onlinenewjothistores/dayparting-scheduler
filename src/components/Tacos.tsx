// TACOS: total sales (live with a Seller Central key, else uploaded) and the figures the tables show.
import { createContext, useState, type ChangeEvent } from 'react'
import type { TermRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { loadReport } from '../lib/data.ts'
import { acos, addDays, count, dateTime, day, pct, today } from '../lib/format.ts'
import { supabase } from '../lib/supabase.ts'
import { adByAsin, joinSales, liveProducts, parseBusinessReport, storeSales, type LiveSales, type TacosRow } from '../lib/tacos.ts'
import { Notice, useLoad } from './ui.tsx'

interface Saved { from_date: string; to_date: string; rows: TacosRow[]; uploaded_at: string }

/** TACOS of each ASIN, as text. Empty until a report is uploaded. */
export const ProductTacos = createContext(new Map<string, string>())

interface Live extends LiveSales { synced_at: string | null; last_error: string | null }

const ratio = (spend: number, sales: number) => (spend > 0 && sales === 0 ? 'No sales' : pct(acos(spend, sales)))

/** `date` is '' for the 14 days, else the one day on screen. */
export function useSales(date: string, products: TermRow[], fetched: string) {
  const state = useLoad(async () => {
    // Fails only while the new table is not there yet; the upload then works as before.
    const key = await supabase.from('sp_sales').select('days,products,synced_at,last_error').eq('has_key', true).maybeSingle()
    const live = key.error ? null : (key.data as Live | null)
    if (live) return { live, saved: null, ads: (await loadReport(addDays(today(), -13))).filter((r) => !r.is_sample) }
    const { data, error } = await supabase.from('total_sales').select('from_date,to_date,rows,uploaded_at')
    if (error) throw new Error(error.message)
    const saved = (data?.[0] as Saved | undefined) ?? null
    // Ad spend for the same dates as the sales, from the day-by-day campaign figures.
    const ads = saved ? (await loadReport(saved.from_date)).filter((r) => !r.is_sample && r.date <= saved.to_date) : []
    return { live, saved, ads }
  })
  const live = state.data?.live ?? null
  const saved = state.data?.saved ?? null
  // Uploaded sales are for their own dates, so a single day has nothing to compare with.
  const store = live ? storeSales(live, date || addDays(today(), -13), date || today()) : null
  const known = live ? store!.dates.length > 0 : !!saved && !date
  const ads = (state.data?.ads ?? []).filter((r) => !store || store.dates.includes(r.date))
  const total = store ? store.total : (saved?.rows ?? []).reduce((n, r) => n + r.sales, 0)
  const spend = new Map<string, number>()
  for (const r of ads) spend.set(r.campaign_name, (spend.get(r.campaign_name) ?? 0) + r.spend)
  const allSpend = ads.reduce((n, r) => n + r.spend, 0)
  const perProduct: [string, string][] = live
    ? [...liveProducts(live, products, fetched, date)].map(([asin, f]) => [asin, ratio(f.spend, f.sales)])
    : date ? [] : (saved?.rows ?? []).flatMap((r): [string, string][] => (r.ad ? [[r.asin, ratio(r.ad.spend, r.sales)]] : []))
  return {
    live, saved, total, products: new Map(perProduct), error: state.error, reload: state.reload, loading: state.loading,
    /** The first day with ad figures, when that is after the first day of the sales. */
    late: saved ? ads.reduce((d, r) => (!d || r.date < d ? r.date : d), '') : '',
    store: known ? pct(acos(allSpend, total)) : '—',
    /** This campaign's ad spend as a share of the whole store's sales. */
    share: (campaign: string) => (known ? pct(acos(spend.get(campaign) ?? 0, total)) : '—'),
  }
}

/** `products` and `fetched` are the saved Products report and the India date it was asked from Amazon. */
export function UploadSales({ sales, products, fetched }: { sales: ReturnType<typeof useSales>; products: TermRow[]; fetched: string }) {
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string }>()
  const [busy, setBusy] = useState(false)

  // Yesterday is the last full day a Business Report has.
  const end = fetched || today()
  const fromDate = from || addDays(end, -13)
  const toDate = to || addDays(end, -1)
  const { saved, late, live } = sales

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target
    const file = input.files?.[0]
    if (!file) return
    setBusy(true); setMessage(undefined)
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('File is larger than 5 MB.')
      if (toDate < fromDate) throw new Error('"To" is before "From".')
      const sold = parseBusinessReport(await file.text())
      const ads = adByAsin(products, fetched, fromDate, toDate)
      const { error } = await supabase.from('total_sales').upsert(
        { from_date: fromDate, to_date: toDate, rows: joinSales(sold, ads), uploaded_at: new Date().toISOString() },
        { onConflict: 'user_id,profile_id' })
      if (error) throw new Error(error.message)
      setMessage(ads ? { kind: 'ok', text: `Saved ${count(sold.length)} products.` }
        : { kind: 'warn', text: `Saved ${count(sold.length)} products. TACOS for each product needs the dates shown by default, after Get from Amazon on the Products tab.` })
      sales.reload()
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message })
    }
    input.value = ''
    setBusy(false)
  }

  // Until it is known whether there is a key, neither is shown.
  if (sales.loading) return null
  // With a Seller Central key the sales come from Amazon, so there is nothing to upload.
  if (live) return (
    <div className="mb-3 rounded-lg border border-[#d5d9d9] bg-white px-4 py-2.5 text-sm">
      <p className="text-slate-600">
        {live.synced_at ? <>TACOS uses live total sales from Amazon. Updated {dateTime(live.synced_at)}, about once an hour.</>
          : 'TACOS is waiting for the first total sales from Amazon (about 5 minutes).'}
      </p>
      {live.last_error && <p className="mt-1 text-xs text-amber-700">{live.last_error}</p>}
    </div>
  )

  return (
    <div className="mb-3 rounded-lg border border-[#d5d9d9] bg-white px-4 py-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-slate-600">
          {saved ? <>TACOS uses total sales from <strong>{day(saved.from_date)}</strong> to <strong>{day(saved.to_date)}</strong>.</>
            : 'TACOS shows after you upload your total sales.'}
        </p>
        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Upload total sales</button>
      </div>
      {late && saved && late > saved.from_date && <p className="mt-1 text-xs text-amber-700">Ad figures start only on {day(late)}, so TACOS is lower than the real one.</p>}
      {sales.error && <Notice kind="error">{sales.error}</Notice>}
      {open && (
        <div className="mt-2 border-t border-[#e7e7e7] pt-2">
          <p className="mb-2 text-slate-600">
            In Seller Central open <strong>Business Reports → Detail Page Sales and Traffic by Child Item</strong>, choose these dates,
            and download the CSV for the same store.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label><span className="label">From</span><input className="input" type="date" value={fromDate} onChange={(e) => setFrom(e.target.value)} /></label>
            <label><span className="label">To</span><input className="input" type="date" value={toDate} onChange={(e) => setTo(e.target.value)} /></label>
            <label className={`btn btn-primary ${busy ? 'opacity-50' : ''}`}>{busy ? 'Reading…' : 'Choose Business Report'}
              <input type="file" accept=".csv,text/csv" className="sr-only" disabled={busy} onChange={upload} />
            </label>
          </div>
          {message && <div className="mt-2"><Notice kind={message.kind}>{message.text}</Notice></div>}
        </div>
      )}
    </div>
  )
}
