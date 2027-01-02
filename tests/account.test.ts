import { describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync } from 'node:fs'
import { loginProblem, passwordExpired, passwordTooNew } from '../supabase/functions/_shared/account.ts'

describe('login changes', () => {
  it('needs the current password and something to change', () => {
    expect(loginProblem('newname', '', '')).toMatch('current password')
    expect(loginProblem('', '', 'old-pass')).toMatch('new username or')
  })
  it('rejects weak or unchanged values and accepts good ones', () => {
    expect(loginProblem('a b', '', 'old-pass')).toMatch('Username')
    expect(loginProblem('', 'short', 'old-pass')).toMatch('12 characters')
    for (const p of ['Aa1!short', 'alllowercase1!', 'ALLUPPERCASE1!', 'NoNumberHere!!', 'NoSymbolHere12'])
      expect(loginProblem('', p, 'old-pass')).toMatch('12 characters')
    expect(loginProblem('', 'My-Admin-Pass-9', 'old-pass', 'admin')).toMatch('username')
    expect(loginProblem('', 'NewJothi#2027x', 'old-pass')).toMatch('company name')
    expect(loginProblem('', 'Same-Password-1', 'Same-Password-1')).toMatch('same')
    expect(loginProblem('ragul', 'Long-Password-42', 'old-pass')).toBe('')
  })
  it('asks for a new password after a year, or when no date is recorded', () => {
    const now = Date.parse('2027-01-02T00:00:00Z')
    expect(passwordExpired('2026-01-03T00:00:00Z', now)).toBe(false)
    expect(passwordExpired('2026-01-02T00:00:00Z', now)).toBe(true)
    for (const v of [undefined, '', 'nonsense']) expect(passwordExpired(v, now)).toBe(true)
  })
})

describe('password history', () => {
  it('allows one change a day', () => {
    const now = Date.parse('2027-01-02T12:00:00Z')
    expect(passwordTooNew('2027-01-02T00:00:00Z', now)).toBe(true)
    for (const v of ['2027-01-01T11:00:00Z', undefined, 'nonsense']) expect(passwordTooNew(v, now)).toBe(false)
  })
  it('remembers the last ten, as hashes, for the server only', async () => {
    const db = new PGlite({ extensions: { pgcrypto } })
    const id = '00000000-0000-0000-0000-00000000000a'
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema extensions; create schema auth; create table auth.users (id uuid primary key);
      grant usage on schema public, extensions to anon, authenticated, service_role;
      insert into auth.users values ('${id}')`)
    await db.exec(readFileSync('supabase/migrations/017_password_history.sql', 'utf8'))
    const used = async (p: string) => (await db.query<{ u: boolean }>('select password_used($1, $2) as u', [id, p])).rows[0].u
    for (let i = 1; i <= 11; i++) await db.query('select remember_password($1, $2)', [id, `Secret-Pass-${i}!`])
    expect(await used('Secret-Pass-11!')).toBe(true)
    expect(await used('Secret-Pass-2!')).toBe(true)
    expect(await used('Secret-Pass-1!')).toBe(false)
    const rows = (await db.query<{ hash: string }>('select hash from password_history')).rows
    expect(rows).toHaveLength(10)
    expect(rows.some((r) => r.hash.includes('Secret'))).toBe(false)
    await db.exec('set role authenticated')
    await expect(db.query('select * from password_history')).rejects.toThrow(/permission denied/)
    await expect(db.query('select password_used($1, $2)', [id, 'x'])).rejects.toThrow(/permission denied/)
  }, 60_000)
})
