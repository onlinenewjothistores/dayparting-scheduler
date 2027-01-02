import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { adByAsin, joinSales, parseBusinessReport } from '../src/lib/tacos.ts'

const file = '\uFEFF"(Parent) ASIN","(Child) ASIN","Title","Units Ordered","Units Ordered - B2B","Ordered Product Sales","Ordered Product Sales - B2B"\n'
  + '"B0PARENT01","B0CHILD001","Bag, blue","3","1","₹1,23,456.00","₹100.00"\n'
  + '"B0PARENT01","B0CHILD001","Bag, blue","1","0","₹44.00","₹0.00"\n'
  + '"B0PARENT01","B0CHILD002","Bag, red","0","0","₹0.00","₹0.00"\n'

it('reads child ASINs and total sales, without adding B2B twice', () => {
  expect(parseBusinessReport(file)).toEqual([{ asin: 'B0CHILD001', sales: 123500, units: 4 }, { asin: 'B0CHILD002', sales: 0, units: 0 }])
  expect(() => parseBusinessReport('Date,Clicks\n1,2')).toThrow(/Child Item/)
})

const ad = (value: string, spend: number, last = 0) => ({ campaign: 'c', value, by: 's', impressions: 0, clicks: 0, spend, orders: 0, sales: spend * 2,
  ...(last ? { days: { '2027-01-02': { impressions: 0, clicks: 0, spend: last, orders: 0, sales: last * 2 } } } : {}) })

it('takes ad figures for exactly the dates of the sales, or none', () => {
  const rows = [ad('B0CHILD001', 100, 10), ad('b0child001', 50), ad('B0NOSALE01', 5)]
  expect(adByAsin(rows, '2027-01-02', '2026-12-20', '2027-01-01')!.get('B0CHILD001')).toEqual({ spend: 140, sales: 280 })
  expect(adByAsin(rows, '2027-01-02', '2026-12-20', '2027-01-02')!.get('B0CHILD001')).toEqual({ spend: 150, sales: 300 })
  expect(adByAsin(rows, '2027-01-02', '2026-12-01', '2027-01-01')).toBeNull()
  const joined = joinSales(parseBusinessReport(file), adByAsin(rows, '2027-01-02', '2026-12-20', '2027-01-02'))
  expect(joined.map((r) => [r.asin, r.sales, r.ad?.spend])).toEqual([['B0CHILD001', 123500, 150], ['B0NOSALE01', 0, 5], ['B0CHILD002', 0, 0]])
})

it('SQL 014: you see and save only the total sales of the profile in use', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-00000000000a'::uuid $$;
    grant usage on schema auth to authenticated, service_role; grant execute on function auth.uid() to authenticated, service_role;
    create function public.current_profile() returns text language sql as $$ select 'P' $$;
    insert into auth.users values (auth.uid());`)
  await db.exec(readFileSync('supabase/migrations/014_total_sales.sql', 'utf8'))
  await db.exec(`insert into public.total_sales (user_id, profile_id, from_date, to_date, rows) values (auth.uid(), 'OTHER', '2027-01-01', '2027-01-01', '[]')`)
  await db.exec('set role authenticated')
  await db.exec(`insert into public.total_sales (from_date, to_date, rows) values ('2027-01-01', '2027-01-02', '[]')`)
  expect((await db.query('select profile_id from public.total_sales')).rows).toEqual([{ profile_id: 'P' }])
  await expect(db.exec(`insert into public.total_sales (profile_id, from_date, to_date, rows) values ('X', '2027-01-01', '2027-01-01', '[]')`)).rejects.toThrow(/row-level/)
  await expect(db.exec('delete from public.total_sales')).rejects.toThrow(/permission/)
}, 60000)
