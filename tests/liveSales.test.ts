import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { dailySales, runSales } from '../supabase/functions/_shared/salesSync.ts'
import { liveProducts, storeSales } from '../src/lib/tacos.ts'

const answer = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))
const day = (date: string, amount: string) => ({ interval: `${date}T00:00+05:30--${date}T23:59+05:30`, totalSales: { amount, currencyCode: 'INR' } })

function fakeDb(row: Record<string, unknown>, rows: unknown[]) {
  const saved: Record<string, unknown>[] = []
  const chain = (data: unknown) => {
    const c = { select: () => c, match: () => c, eq: () => c, maybeSingle: () => Promise.resolve({ data, error: null }),
      then: (f: (v: unknown) => unknown) => f({ data, error: null }) }
    return c
  }
  return {
    saved,
    from: (table: string) => (table === 'term_reports' ? chain({ rows }) : { ...chain([row]), update: (v: Record<string, unknown>) => (saved.push(v), chain(null)) }),
    rpc: () => Promise.resolve({ data: { client_secret: 's', refresh_token: 't' }, error: null }),
  }
}

it('asks for India days and reads the totals', async () => {
  let url = ''
  const out = await dailySales('tok', '2027-01-01', '2027-01-02', 'B0CHILD001', ((u: string) => (url = u, answer({ payload: [day('2027-01-01', '10.50')] }))) as typeof fetch)
  expect(out).toEqual({ '2027-01-01': 10.5 })
  expect(url).toContain('sellingpartnerapi-eu.amazon.com/sales/v1/orderMetrics')
  expect(decodeURIComponent(url)).toContain('interval=2027-01-01T00:00:00+05:30--2027-01-03T00:00:00+05:30')
  await expect(dailySales('tok', '2027-01-01', '2027-01-01', '', (() => answer({}, 403)) as typeof fetch)).rejects.toThrow(/Inventory and Order Tracking/)
})

it('fetches the store and advertised products once an hour', async () => {
  const now = new Date('2027-01-02T07:00:00Z')
  const row = { user_id: 'u', profile_id: 'P', client_id: 'c', requested_at: null as string | null, synced_at: null as string | null, products: {} }
  const calls: string[] = []
  const get = ((u: string) => (calls.push(u), u.includes('auth/o2') ? answer({ access_token: 'a' }) : answer({ payload: [day('2027-01-02', '99')] }))) as typeof fetch
  const db = fakeDb(row, [{ value: 'b0child001', spend: 5 }, { value: 'B0NOSPEND1', spend: 0 }])
  await runSales(db, now, get)
  expect(calls).toHaveLength(3)
  expect(db.saved.map((v) => Object.keys(v)[0])).toEqual(['requested_at', 'days', 'products'])
  calls.length = 0
  Object.assign(row, { requested_at: now.toISOString(), synced_at: now.toISOString(), products: { B0CHILD001: { at: now.toISOString(), days: {} } } })
  await runSales(db, new Date(now.getTime() + 5 * 60_000), get)
  expect(calls).toHaveLength(0)
})

it('keeps a refused key as a message, without the secrets', async () => {
  const row = { user_id: 'u', profile_id: 'P', client_id: 'c', requested_at: null, synced_at: null, products: {} }
  const db = fakeDb(row, [])
  await runSales(db, new Date(), (() => answer({ error: 'invalid_grant' }, 400)) as typeof fetch)
  expect(db.saved.at(-1)!.last_error).toBe('Amazon refused the Seller Central key (invalid_grant).')
})

it('compares ad spend and sales of the same days', () => {
  const live = { days: { '2027-01-01': 100, '2027-01-02': 50 }, products: { B0CHILD001: { days: { '2026-12-31': 300, '2027-01-01': 100, '2027-01-02': 900 } } } }
  expect(storeSales(live, '2027-01-02', '2027-01-02')).toEqual({ total: 50, dates: ['2027-01-02'] })
  const figures = (spend: number) => ({ impressions: 0, clicks: 0, spend, orders: 0, sales: 0 })
  const rows = [{ campaign: 'c', value: 'B0CHILD001', by: 's', ...figures(60), days: { '2027-01-01': figures(20), '2027-01-02': figures(10) } },
    { campaign: 'c', value: 'B0NOTYET01', by: 's', ...figures(5) }]
  // The day of the fetch (2 Jan) is left out of both.
  expect([...liveProducts(live, rows, '2027-01-02')]).toEqual([['B0CHILD001', { spend: 50, sales: 400 }]])
  expect([...liveProducts(live, rows, '2027-01-02', '2027-01-01')]).toEqual([['B0CHILD001', { spend: 20, sales: 100 }]])
  expect(liveProducts(live, rows, '2027-01-02', '2027-01-02').size).toBe(0)
})

it('SQL 015: keys go to Vault, the website sees only the profile in use and no secret', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-00000000000a'::uuid $$;
    grant usage on schema auth to authenticated, service_role; grant execute on function auth.uid() to authenticated, service_role;
    create schema vault; create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text);
    create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(s text, n text, d text) returns void language sql as $$ insert into vault.secrets (name, secret) values (n, s) $$;
    create function vault.update_secret(i uuid, s text) returns void language sql as $$ update vault.secrets set secret = s where id = i $$;
    create function public.current_profile() returns text language sql as $$ select 'P' $$;
    insert into auth.users values (auth.uid());`)
  await db.exec(readFileSync('supabase/migrations/015_live_sales.sql', 'utf8'))
  await db.exec(`select public.save_sp_key(auth.uid(), 'P', 'id', 'sec', 'tok'); select public.save_sp_key(auth.uid(), 'P', 'id2', '', '');
    select public.save_sp_key(auth.uid(), 'OTHER', 'id', 'sec', '');`)
  expect((await db.query(`select public.get_sp_secrets(auth.uid(), 'P') as s`)).rows).toEqual([{ s: { client_secret: 'sec', refresh_token: 'tok' } }])
  await db.exec('set role authenticated')
  expect((await db.query('select profile_id, client_id, has_key from public.sp_sales')).rows).toEqual([{ profile_id: 'P', client_id: 'id2', has_key: true }])
  await expect(db.query(`select public.get_sp_secrets(auth.uid(), 'P')`)).rejects.toThrow(/permission/)
  await expect(db.exec('update public.sp_sales set has_key = false')).rejects.toThrow(/permission/)
  await db.exec('reset role')
  await db.exec(`select public.clear_sp_key(auth.uid(), 'P')`)
  expect((await db.query(`select count(*)::int as n from vault.secrets`)).rows).toEqual([{ n: 1 }])
}, 60_000)
