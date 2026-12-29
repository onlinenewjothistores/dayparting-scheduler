export const LOGIN_DOMAIN = 'dayparting.local'

/** What is wrong with a requested login change, or '' when it is fine. */
export function loginProblem(username: string, password: string, currentPassword: string): string {
  if (!currentPassword) return 'Enter your current password.'
  if (!username && !password) return 'Enter a new username or a new password.'
  if (username && !/^[a-z0-9._-]{3,30}$/i.test(username))
    return 'Username: 3 to 30 letters, numbers, dot, dash or underscore.'
  if (password && password.length < 8) return 'The new password needs at least 8 characters.'
  if (password && password === currentPassword) return 'The new password is the same as the current one.'
  return ''
}
