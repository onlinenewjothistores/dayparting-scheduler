import { useState } from 'react'
import type { TermRow } from '../../supabase/functions/_shared/amazonReport.ts'
import { supabase } from '../lib/supabase.ts'
import { asinIn, brandIn, noTags, parseList, parseProducts, sumBy, type Tags } from '../lib/tags.ts'
import Breakdown from './Breakdown.tsx'
import Tag, { Colour } from './Tag.tsx'
import { Notice, useLoad } from './ui.tsx'

export interface Lists { own_brands: string; competitor_brands: string; products: string }

export function useTags() {
  const state = useLoad(async (): Promise<Lists> => {
    const { data, error } = await supabase.from('tag_settings').select('own_brands,competitor_brands,products')
    if (error) throw new Error(error.message)
    return (data?.[0] as Lists | undefined) ?? { own_brands: '', competitor_brands: '', products: '' }
  })
  const saved = state.data
  const tags: Tags = saved
    ? { own: parseList(saved.own_brands), competitors: parseList(saved.competitor_brands), products: parseProducts(saved.products) }
    : noTags()
  async function save(lists: Lists) {
    const { error } = await supabase.from('tag_settings').upsert(lists, { onConflict: 'user_id,profile_id' })
    if (error) throw new Error(error.message)
    state.reload()
  }
  return { saved, tags, error: state.error, save }
}

export function Setup({ saved, onSave }: { saved: Lists; onSave: (l: Lists) => Promise<void> }) {
  const [lists, setLists] = useState(saved)
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string }>()
  const count = parseProducts(lists.products).size

  async function submit() {
    setStatus(undefined)
    try { await onSave(lists); setStatus({ kind: 'ok', text: `Saved. ${count} products read.` }) }
    catch (e) { setStatus({ kind: 'error', text: (e as Error).message }) }
  }
  const field = (key: keyof Lists, label: string, placeholder: string, rows: number) => (
    <label className="mb-3 block text-sm font-medium">{label}
      <textarea className="input mt-1 font-normal" rows={rows} placeholder={placeholder} value={lists[key]}
        onChange={(e) => setLists({ ...lists, [key]: e.target.value })} />
    </label>
  )

  return (
    <div className="card mb-4 max-w-2xl">
      {field('own_brands', 'Your brand names (separate with commas)', 'American Traveller', 2)}
      {field('competitor_brands', 'Competitor brand names (separate with commas)', 'Safari, Skybags', 2)}
      {field('products', 'Your products, one per line: ASIN, colour, name. You can paste from Excel.', 'B0ABCDEFGH, Blue, Trolley cover', 8)}
      <p className="mb-3 text-xs text-slate-500">{count} products read.</p>
      {status && <Notice kind={status.kind}>{status.text}</Notice>}
      <button type="button" className="btn btn-primary" onClick={submit}>Save my lists</button>
    </div>
  )
}

export function Competitors({ keywords, searchTerms, mine, none }: { keywords: TermRow[]; searchTerms: TermRow[]; mine: Set<string>; none?: string }) {
  const other = (rows: TermRow[]) => sumBy(rows, (r) => { const a = asinIn(r.value); return a && !mine.has(a) ? a : '' })
  return (
    <>
      {!mine.size && <Notice kind="warn">Get the Products tab first, or add your ASINs in My lists. Without them your own ASINs cannot be told apart.</Notice>}
      <Breakdown title="Other ASINs you target" first="ASIN" rows={other(keywords)} empty={none ?? 'None found. Get the Keywords tab first.'}
        note="How your ads did where you target these product pages. Amazon does not show what their sellers spend or sell." />
      <Breakdown title="Other ASINs your ads showed on" first="ASIN" rows={other(searchTerms)} empty={none ?? 'None found. Get the Search terms tab first.'} />
    </>
  )
}

export function Brands({ searchTerms, tags, none }: { searchTerms: TermRow[]; tags: Tags; none?: string }) {
  const type = (r: TermRow) => brandIn(r.value, tags.own) ? 'Your brand' : brandIn(r.value, tags.competitors) ? 'Competitor brands' : 'No brand in the words'
  return (
    <>
      {!tags.own.length && !tags.competitors.length && <Notice kind="warn">Add brand names in My lists first.</Notice>}
      <Breakdown title="What shoppers typed, by brand type" first="Type" rows={sumBy(searchTerms, type)} empty={none ?? 'Get the Search terms tab first.'} />
      <Breakdown title="By brand name" first="Brand" rows={sumBy(searchTerms, (r) => brandIn(r.value, tags.own) || brandIn(r.value, tags.competitors))}
        label={(name) => <>{name} <Tag tone={tags.own.includes(name) ? 'own' : 'competitor'}>{tags.own.includes(name) ? 'Yours' : 'Competitor'}</Tag></>}
        empty={none ?? 'No search term holds one of your listed brand names.'} />
    </>
  )
}

export function Colours({ products, tags, none }: { products: TermRow[]; tags: Tags; none?: string }) {
  const colourOf = (r: TermRow) => {
    const c = tags.products.get(r.value.toUpperCase())?.colour.toLowerCase() ?? ''
    return c ? c[0].toUpperCase() + c.slice(1) : 'No colour set'
  }
  return (
    <Breakdown title="By product colour" first="Colour" rows={sumBy(products, colourOf)} empty={none ?? 'Get the Products tab first.'}
      note="Colours come from My lists." label={(name) => (name === 'No colour set' ? name : <Colour name={name} />)} />
  )
}
