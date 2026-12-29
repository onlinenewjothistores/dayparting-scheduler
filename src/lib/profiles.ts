import { callFunction, supabase } from './supabase.ts'

export interface Profile { id: string; name: string }

/** Saved profile IDs live on the login itself, so no database change is needed. */
export async function loadProfiles() {
  const [{ data: auth }, { data: settings, error }] = await Promise.all([
    supabase.auth.getUser(), supabase.from('amazon_settings').select('client_id,region,profile_id').maybeSingle(),
  ])
  if (error) throw new Error(error.message)
  const meta = auth.user?.user_metadata ?? {}
  const saved: Profile[] = Array.isArray(meta.profiles) ? meta.profiles : []
  const current: string = settings?.profile_id ?? ''
  const profiles = current && !saved.some((p) => p.id === current) ? [{ id: current, name: current }, ...saved] : saved
  return { profiles, current, settings, synced: meta.synced_profile as string | undefined }
}

export async function saveMeta(data: { profiles?: Profile[]; synced_profile?: string }) {
  const { error } = await supabase.auth.updateUser({ data })
  if (error) throw new Error(error.message)
}

/** Keys stay as saved; only the profile ID changes. */
export async function useProfile(id: string) {
  const { settings } = await loadProfiles()
  await callFunction('settings', {
    action: 'save', clientId: settings?.client_id ?? '', region: settings?.region ?? 'EU', profileId: id,
    clientSecret: '', refreshToken: '',
  })
}
