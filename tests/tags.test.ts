import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { asinIn, brandIn, parseList, parseProducts, sumBy } from '../src/lib/tags.ts'

it('reads pasted products, finds ASINs and matches whole brand words', () => {
  const p = parseProducts('ASIN\tColour\tName\nB0ABCDEFGH\tBlue\tTrolley cover\nb0abcdefg1, red, Small, soft\njunk')
  expect([...p]).toEqual([['B0ABCDEFGH', { colour: 'Blue', name: 'Trolley cover' }], ['B0ABCDEFG1', { colour: 'red', name: 'Small soft' }]])
  expect(asinIn('asin="B0ABCDEFGH"')).toBe('B0ABCDEFGH')
  expect(asinIn('b0abcdefgh')).toBe('B0ABCDEFGH')
  expect(asinIn('trolley cover')).toBe('')
  expect(parseList('Skybags, Safari\nSafari')).toEqual(['Skybags', 'Safari'])
  expect(brandIn('american traveller trolley', ['American Traveller'])).toBe('American Traveller')
  expect(brandIn('safaris cover', ['safari'])).toBe('')
  const row = { campaign: 'A', value: 'x', by: '', impressions: 1, clicks: 2, spend: 3, orders: 0, sales: 0 }
  expect(sumBy([row, row, { ...row, value: '' }], (r) => r.value)).toEqual([['x', { impressions: 2, clicks: 4, spend: 6, orders: 0, sales: 0 }]])
})

it('SQL 011: you can save only your own lists for the profile in use', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-00000000000a'::uuid $$;
    grant usage on schema auth to authenticated, service_role; grant execute on function auth.uid() to authenticated, service_role;
    create function public.current_profile() returns text language sql as $$ select 'P' $$;
    insert into auth.users values (auth.uid());`)
  await db.exec(readFileSync('supabase/migrations/010_term_reports.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/011_products_and_tags.sql', 'utf8'))
  await db.exec(`insert into public.term_reports (user_id, profile_id, kind) values (auth.uid(), 'P', 'products')`)
  await db.exec('set role authenticated')
  await db.exec(`insert into public.tag_settings (own_brands) values ('mine')`)
  await db.exec(`update public.tag_settings set own_brands = 'mine2'`)
  await expect(db.exec(`insert into public.tag_settings (profile_id) values ('OTHER')`)).rejects.toThrow(/row-level/)
  await expect(db.exec('delete from public.tag_settings')).rejects.toThrow(/permission/)
}, 60000)
