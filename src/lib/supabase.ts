import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

// Guard against a secret key being pasted into the frontend by mistake.
export const keyIsSecret = !!key && (key.startsWith('sb_secret_') || isServiceRoleJwt(key))
function isServiceRoleJwt(k: string) {
  try { return JSON.parse(atob(k.split('.')[1])).role === 'service_role' } catch { return false }
}

export const configured = !!url && !!key && !keyIsSecret
export const supabase = createClient(configured ? url! : 'https://not-configured.invalid', configured ? key! : 'none')

/** Call an Edge Function and surface its own error message. */
export async function callFunction<T>(name: string, body: object): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    const detail = await (error as { context?: Response }).context?.json?.().catch(() => null)
    throw new Error(detail?.error ?? `Edge Function "${name}" is not reachable. Is it deployed?`)
  }
  return data as T
}

/** Supabase returns at most 1000 rows per request, so read in pages. */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) return out
  }
}
