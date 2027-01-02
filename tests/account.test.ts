import { describe, expect, it } from 'vitest'
import { loginProblem, passwordExpired } from '../supabase/functions/_shared/account.ts'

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
