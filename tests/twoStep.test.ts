import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { twoStepDone } from '../supabase/functions/_shared/account.ts'

it('counts only a login that passed the code', () => {
  expect(twoStepDone({ aal: 'aal2' }, true)).toBe(true)
  for (const claims of [{ aal: 'aal1' }, {}, null, undefined]) {
    expect(twoStepDone(claims, true)).toBe(false)
    expect(twoStepDone(claims, false)).toBe(true)
  }
})

it('hides every table until the code is entered, but not from server jobs', async () => {
  const db = new PGlite()
  await db.exec(`
    create role authenticated; create role service_role bypassrls; create schema auth;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt', true), ''), '{}')::jsonb $$;
    grant usage on schema auth, public to authenticated, service_role;
    create table public.a (v int); create table public.b (v int);
    alter table public.a enable row level security; alter table public.b enable row level security;
    create policy own on public.a for all to authenticated using (true);
    create policy own on public.b for all to authenticated using (true);
    grant select, insert on public.a, public.b to authenticated, service_role;
    insert into public.a values (1); insert into public.b values (1);`)
  await db.exec(readFileSync('supabase/migrations/016_two_step_login.sql', 'utf8'))
  const as = async (role: string, aal: string, sql: string) => {
    await db.exec(`set role ${role}; select set_config('request.jwt', '{"aal":"${aal}"}', false);`)
    try { return (await db.query(sql)).rows } finally { await db.exec('reset role') }
  }
  for (const table of ['a', 'b']) {
    expect(await as('authenticated', 'aal1', `select * from public.${table}`)).toHaveLength(0)
    await expect(as('authenticated', 'aal1', `insert into public.${table} values (2)`)).rejects.toThrow(/row-level security/)
    expect(await as('authenticated', 'aal2', `select * from public.${table}`)).toHaveLength(1)
    expect(await as('service_role', '', `select * from public.${table}`)).toHaveLength(1)
  }
}, 60_000)
