// TACOS = ad spend / TOTAL sales. Total sales come from the Seller Central Business Report
// "Detail Page Sales and Traffic by Child Item"; ad figures come from Amazon Ads.
import Papa from 'papaparse'
import type { TermRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { addDays } from './format.ts'

export interface SaleRow { asin: string; sales: number; units: number }
/** ad is null when the ad figures do not cover the same dates as the sales. */
export interface TacosRow extends SaleRow { ad: { spend: number; sales: number } | null }

const money = (v: string | undefined) => {
  const s = (v ?? '').replace(/[₹,\s]|INR|Rs\.?/gi, '')
  if (s === '' || s === '-') return 0
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

/** One row per child ASIN. The B2B columns are part of the totals, so they are not added again. */
export function parseBusinessReport(text: string): SaleRow[] {
  const table = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' }).data
  const head = (table[0] ?? []).map((h) => h.toLowerCase().replace(/\s+/g, ' ').trim())
  const child = head.findIndex((h) => h.includes('child') && h.includes('asin'))
  const asin = child >= 0 ? child : head.indexOf('asin')
  const sales = head.indexOf('ordered product sales')
  const units = head.indexOf('units ordered')
  if (asin < 0 || sales < 0) {
    throw new Error('This is not the expected file. Download "Detail Page Sales and Traffic by Child Item" as CSV. It needs the columns "(Child) ASIN" and "Ordered Product Sales".')
  }
  const out = new Map<string, SaleRow>()
  for (const line of table.slice(1)) {
    const id = (line[asin] ?? '').trim().toUpperCase()
    if (!/^[A-Z0-9]{10}$/.test(id)) continue
    const s = money(line[sales]), u = units < 0 ? 0 : money(line[units])
    if (Number.isNaN(s) || Number.isNaN(u)) throw new Error(`Could not read the sales of ${id}.`)
    const row = out.get(id) ?? { asin: id, sales: 0, units: 0 }
    row.sales += s
    row.units += u
    out.set(id, row)
  }
  if (!out.size) throw new Error('No products found in this file.')
  return [...out.values()]
}

/**
 * Ad spend and ad sales per ASIN for exactly from..to, or null when the products report cannot give
 * those dates: it holds 14 days added together, and single figures for the last day.
 */
export function adByAsin(products: TermRow[], fetched: string, from: string, to: string): Map<string, { spend: number; sales: number }> | null {
  if (!fetched || from !== addDays(fetched, -13)) return null
  const withoutLast = to === addDays(fetched, -1) && products.some((r) => r.days)
  if (to !== fetched && !withoutLast) return null
  const out = new Map<string, { spend: number; sales: number }>()
  for (const r of products) {
    const id = r.value.toUpperCase()
    const last = withoutLast ? r.days?.[fetched] : undefined
    const t = out.get(id) ?? { spend: 0, sales: 0 }
    t.spend += r.spend - (last?.spend ?? 0)
    t.sales += r.sales - (last?.sales ?? 0)
    out.set(id, t)
  }
  return out
}

/** What the server keeps for a store that has a Seller Central key. */
export interface LiveSales { days: Record<string, number>; products: Record<string, { days: Record<string, number> }> }

const between = (days: Record<string, number>, from: string, to: string) =>
  Object.entries(days).reduce((n, [d, sales]) => (d >= from && d <= to ? n + sales : n), 0)

/** Store sales of from..to, and the dates that have a figure. */
export function storeSales(live: LiveSales, from: string, to: string) {
  return { total: between(live.days, from, to), dates: Object.keys(live.days).filter((d) => d >= from && d <= to) }
}

/**
 * Ad spend and total sales of each advertised ASIN for one day (date) or, without a date, for the
 * full days of the products report. The day it was fetched is left out: its ad figures are not complete.
 * An ASIN whose sales are not fetched yet is left out.
 */
export function liveProducts(live: LiveSales, products: TermRow[], fetched: string, date = ''): Map<string, { spend: number; sales: number }> {
  const out = new Map<string, { spend: number; sales: number }>()
  if (!fetched || date >= fetched) return out
  const from = date || addDays(fetched, -13)
  const to = date || addDays(fetched, -1)
  for (const r of products) {
    const id = r.value.toUpperCase()
    const own = live.products[id]
    const figures = date ? r.days?.[date] : r
    if (!own || !figures) continue
    const spend = figures.spend - (date ? 0 : r.days?.[fetched]?.spend ?? 0)
    const t = out.get(id) ?? { spend: 0, sales: between(own.days, from, to) }
    t.spend += spend
    out.set(id, t)
  }
  return out
}

/** Every ASIN that sold or was advertised, highest ad spend first. */
export function joinSales(sold: SaleRow[], ads: Map<string, { spend: number; sales: number }> | null): TacosRow[] {
  const all = new Map<string, TacosRow>(sold.map((r) => [r.asin, { ...r, ad: ads ? ads.get(r.asin) ?? { spend: 0, sales: 0 } : null }]))
  for (const [asin, ad] of ads ?? []) if (!all.has(asin) && ad.spend > 0) all.set(asin, { asin, sales: 0, units: 0, ad })
  return [...all.values()].sort((a, b) => (b.ad?.spend ?? 0) - (a.ad?.spend ?? 0) || b.sales - a.sales)
}
