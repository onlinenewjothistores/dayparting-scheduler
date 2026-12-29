import { describe, expect, it } from 'vitest'
import { loginProblem } from '../supabase/functions/_shared/account.ts'

describe('login changes', () => {
  it('needs the current password and something to change', () => {
    expect(loginProblem('newname', '', '')).toMatch('current password')
    expect(loginProblem('', '', 'old-pass')).toMatch('new username or')
  })
  it('rejects weak or unchanged values and accepts good ones', () => {
    expect(loginProblem('a b', '', 'old-pass')).toMatch('Username')
    expect(loginProblem('', 'short', 'old-pass')).toMatch('8 characters')
    expect(loginProblem('', 'same-password', 'same-password')).toMatch('same')
    expect(loginProblem('ragul', 'a-long-password', 'old-pass')).toBe('')
  })
})
