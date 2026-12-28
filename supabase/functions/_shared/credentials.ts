import type { Credentials } from './amazon.ts'

/** Server only: settings from the table, secrets from Vault. */
// deno-lint-ignore no-explicit-any
export async function loadCredentials(db: any, userId: string): Promise<{ credentials?: Credentials; missing: string[] }> {
  const { data: s, error } = await db.from('amazon_settings').select('*').eq('user_id', userId).maybeSingle()
  if (error) throw error
  const { data: secrets, error: secretError } = await db.rpc('get_amazon_secrets', { p_user_id: userId })
  if (secretError) throw secretError
  const missing = [
    !s?.client_id && 'Client ID', !secrets?.client_secret && 'Client Secret',
    !secrets?.refresh_token && 'Refresh Token', !s?.profile_id && 'Profile ID',
  ].filter(Boolean) as string[]
  if (missing.length) return { missing }
  return {
    missing,
    credentials: {
      region: s.region, clientId: s.client_id, profileId: s.profile_id,
      clientSecret: secrets.client_secret, refreshToken: secrets.refresh_token,
    },
  }
}
