export const LOGIN_DOMAIN = 'dayparting.local'
export const PASSWORD_RULE = 'The new password needs at least 12 characters, with a capital letter, a small letter, a number and a symbol.'
export const PASSWORD_DAYS = 365

/** True when the password is a year old, or was set before these rules (no date recorded). */
export function passwordExpired(changedAt: unknown, now = Date.now()): boolean {
  const at = typeof changedAt === 'string' ? Date.parse(changedAt) : NaN
  return !(now - at < PASSWORD_DAYS * 864e5)
}

/** True within a day of the last change: a password may not be changed twice in 24 hours. */
export function passwordTooNew(changedAt: unknown, now = Date.now()): boolean {
  const at = typeof changedAt === 'string' ? Date.parse(changedAt) : NaN
  return now - at < 864e5
}

/** What is wrong with a requested login change, or '' when it is fine. */
export function loginProblem(username: string, password: string, currentPassword: string, ownName = ''): string {
  if (!currentPassword) return 'Enter your current password.'
  if (!username && !password) return 'Enter a new username or a new password.'
  if (username && !/^[a-z0-9._-]{3,30}$/i.test(username))
    return 'Username: 3 to 30 letters, numbers, dot, dash or underscore.'
  if (password && !(password.length >= 12 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password)))
    return PASSWORD_RULE
  const names = [username, ownName, 'jothi'].filter((n) => n.length >= 3)
  if (password && names.some((n) => password.toLowerCase().includes(n.toLowerCase())))
    return 'The new password must not contain your username or the company name.'
  if (password && password === currentPassword) return 'The new password is the same as the current one.'
  return ''
}

/** Two-step login is switched off. To bring it back: set this to true, run 016 again, deploy the functions and upload the website. */
export const TWO_STEP: boolean = false

/** True when this login may go on: it passed the authenticator code, or no code is asked for. */
export const twoStepDone = (claims: object | null | undefined, required = TWO_STEP) =>
  !required || (claims as { aal?: string } | null | undefined)?.aal === 'aal2'
