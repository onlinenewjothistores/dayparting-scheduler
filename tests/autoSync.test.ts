import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

let status = 'PENDING'
let refuse = false
const started: string[][] = []
vi.mock('../supabase/functions/_shared/credentials.ts', () => ({ loadCredentials: async () => ({ credentials: { profileId: 'P' }, missing: [] }) }))
vi.mock('../supabase/functions/_shared/amazonReport.ts', () => ({
  startReport: async (_: unknown, grain: string, from: string, to: string) => {
    if (refuse) throw new Error('Amazon refused')
    started.push([grain, from, to]); return 'R' + started.length
  },
  readReport: async () => ({ status, rows: status === 'COMPLETED' ? [{ date: '2026-12-31' }] : undefined }),
}))

it('asks once an hour, collects on a later run, and waits an hour after a refusal', async () => {
  const { runSync } = await import('../supabase/functions/_shared/autoSync.ts')
  let row: Record<string, unknown> | null = null
  const imports: unknown[] = []
  const db = {
    from: (name: string) => {
      const q = {
        select: () => q, eq: () => q, maybeSingle: async () => ({ data: row, error: null }),
        upsert: async (v: object) => { row = { ...row, ...v }; return { error: null } },
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: name === 'amazon_settings' ? [{ user_id: 'u' }] : [], error: null }).then(ok),
      }
      return q
    },
    rpc: async (_: string, args: unknown) => { imports.push(args); return { error: null } },
  }
  const at = (t: string) => new Date(`2026-12-31T${t}:00+05:30`)

  await runSync(db, at('13:00'))
  expect(started).toEqual([['hourly', '2026-12-18', '2026-12-31']])
  await runSync(db, at('13:05'))
  expect(imports.length).toBe(0)
  status = 'COMPLETED'
  await runSync(db, at('13:10'))
  expect(imports.length).toBe(1)
  expect([row!.report_id, row!.synced_at]).toEqual([null, at('13:00').toISOString()])
  await runSync(db, at('13:50'))
  expect(started.length).toBe(1)
  refuse = true
  await runSync(db, at('13:55'))
  expect(row!.last_error).toBe('Amazon refused')
  refuse = false
  await runSync(db, at('14:00'))
  expect(started.length).toBe(1)
  await runSync(db, at('14:50'))
  expect(started.length).toBe(2)
})

it('SQL 009: only the server can import; the website can only look at its own profile', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-00000000000a'::uuid $$;
    grant usage on schema auth to authenticated, service_role; grant execute on function auth.uid() to authenticated, service_role;
    create function public.current_profile() returns text language sql as $$ select 'P' $$;
    create table public.campaigns (user_id uuid, profile_id text, name text, source text, unique (user_id, profile_id, name));
    create table public.report_rows (user_id uuid, profile_id text, date date, hour smallint, campaign_name text,
      impressions bigint, clicks bigint, spend numeric, orders bigint, sales numeric);
    grant select, insert, update, delete on public.campaigns, public.report_rows to service_role;
    insert into auth.users values (auth.uid());`)
  await db.exec(readFileSync('supabase/migrations/009_auto_sync.sql', 'utf8'))
  const rows = JSON.stringify([{ date: '2026-12-31', hour: 9, campaign_name: 'A', impressions: 5, clicks: 2, spend: 10.5, orders: 0, sales: 0 }])
  const run = `select public.import_report_for(auth.uid(), 'P', '${rows}'::jsonb)`
  await db.exec('set role service_role')
  await db.exec(run); await db.exec(run)
  expect((await db.query('select * from public.report_rows')).rows.length).toBe(1)
  expect((await db.query('select * from public.campaigns')).rows.length).toBe(1)
  await db.exec(`insert into public.report_sync (user_id, profile_id) values (auth.uid(), 'P'), (auth.uid(), 'OTHER')`)
  await db.exec('reset role; set role authenticated')
  expect((await db.query('select * from public.report_sync')).rows.length).toBe(1)
  await expect(db.exec(run)).rejects.toThrow(/permission/)
  await expect(db.exec(`update public.report_sync set report_id = 'x'`)).rejects.toThrow(/permission/)
}, 60000)

it('SQL 010: keyword figures can only be written by the server and read for the profile in use', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-00000000000a'::uuid $$;
    grant usage on schema auth to authenticated, service_role; grant execute on function auth.uid() to authenticated, service_role;
    create function public.current_profile() returns text language sql as $$ select 'P' $$;
    insert into auth.users values (auth.uid());`)
  await db.exec(readFileSync('supabase/migrations/010_term_reports.sql', 'utf8'))
  await db.exec('set role service_role')
  await db.exec(`insert into public.term_reports (user_id, profile_id, kind) values (auth.uid(), 'P', 'keywords'), (auth.uid(), 'OTHER', 'keywords')`)
  await db.exec('reset role; set role authenticated')
  expect((await db.query('select * from public.term_reports')).rows.length).toBe(1)
  await expect(db.exec(`update public.term_reports set rows = '[]'`)).rejects.toThrow(/permission/)
}, 60000)
