/** Names of website settings that hold a Supabase secret key. Values are never returned. */
export function secretSettings(env: Record<string, string>): string[] {
  return Object.entries(env).filter(([name, value]) => name.startsWith('VITE_') && isSecret(value)).map(([name]) => name)
}

function isSecret(value: string): boolean {
  if (value.includes('sb_secret_')) return true
  try {
    return JSON.parse(atob(value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role'
  } catch {
    return false
  }
}
