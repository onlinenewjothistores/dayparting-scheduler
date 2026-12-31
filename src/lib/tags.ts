// Your brands and product colours, applied to Amazon's figures.
import type { TermRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { add, zero, type Totals } from './summary.ts'

export interface Product { colour: string; name: string }
export interface Tags { own: string[]; competitors: string[]; products: Map<string, Product> }
export const noTags = (): Tags => ({ own: [], competitors: [], products: new Map() })

export const parseList = (text: string) => [...new Set(text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))]

/** One product per line: ASIN, colour, name. Cells copied from Excel are separated by tabs. */
export function parseProducts(text: string): Map<string, Product> {
  const out = new Map<string, Product>()
  for (const line of text.split('\n')) {
    const [first = '', colour = '', ...name] = line.split(line.includes('\t') ? '\t' : ',').map((s) => s.trim())
    const asin = asinIn(first)
    if (asin) out.set(asin, { colour, name: name.join(' ').trim() })
  }
  return out
}

/** The ASIN inside a target or search term, such as asin="B0ABCDEFGH" or b0abcdefgh. */
export const asinIn = (value: string) => value.match(/(?<![a-z0-9])b0[a-z0-9]{8}(?![a-z0-9])/i)?.[0].toUpperCase() ?? ''

/** Whole words only, so a short brand name does not match inside another word. */
const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
export const brandIn = (text: string, brands: string[]) => {
  const t = words(text)
  return brands.find((b) => words(b).trim() && t.includes(words(b))) ?? ''
}

export function sumBy(rows: TermRow[], key: (r: TermRow) => string): [string, Totals][] {
  const out = new Map<string, Totals>()
  for (const r of rows) {
    const k = key(r)
    if (!k) continue
    const t = out.get(k) ?? zero()
    add(t, r)
    out.set(k, t)
  }
  return [...out].sort((a, b) => b[1].spend - a[1].spend)
}
