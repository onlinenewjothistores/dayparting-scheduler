import { expect, it, vi } from 'vitest'

const started: string[] = []
let ready = false, refuse = false
vi.mock('../supabase/functions/_shared/credentials.ts', () => ({ loadCredentials: async () => ({ credentials: { profileId: 'P' }, missing: [] }) }))
vi.mock('../supabase/functions/_shared/amazonReport.ts', () => ({
  startTerms: async (_: unknown, kind: string) => { if (refuse) throw new Error('Amazon refused'); started.push(kind); return 'R-' + kind },
  readTerms: async () => (ready ? { status: 'COMPLETED', rows: [{ value: 'x' }] } : { status: 'PROCESSING' }),
}))

type Row = Record<string, unknown>
const hourly: Row = { report_id: null, requested_at: null }
const terms: Row[] = []
const db = { from: (table: string) => {
  let where: Row = {}
  const q = {
    select: () => q, eq: () => q,
    match: (m: Row) => { where = m; return q },
    maybeSingle: () => Promise.resolve({ data: hourly, error: null }),
    upsert: (v: Row) => { const old = terms.find((r) => r.kind === v.kind); if (old) Object.assign(old, v); else terms.push({ report_id: null, requested_at: null, synced_at: null, ...v }); return Promise.resolve({ error: null }) },
    then: (ok: (v: unknown) => unknown) => ok({ data: table === 'amazon_settings' ? [{ user_id: 'u' }] : terms.filter((r) => r.user_id === where.user_id), error: null }),
  }
  return q
} }
const at = (t: string) => new Date(`2027-01-02T${t}:00+05:30`)

it('fetches the three reports once a day, one at a time, around the hourly sync', async () => {
  const { runTerms } = await import('../supabase/functions/_shared/autoTerms.ts')
  await runTerms(db, at('02:55'))
  expect(started).toEqual([])
  // The hourly report is being prepared, or is about to be asked for: wait.
  Object.assign(hourly, { report_id: 'H', requested_at: at('03:00').toISOString() })
  await runTerms(db, at('03:00'))
  hourly.report_id = null
  await runTerms(db, at('03:40'))
  expect(started).toEqual([])
  await runTerms(db, at('03:10'))
  await runTerms(db, at('03:15'))
  expect(started).toEqual(['products'])
  ready = true
  for (const t of ['03:20', '03:21', '03:22', '03:23', '03:24', '03:25', '03:26']) await runTerms(db, at(t))
  expect(started).toEqual(['products', 'keywords', 'searchTerms'])
  expect(terms.map((r) => [r.report_id, (r.rows as unknown[]).length])).toEqual([[null, 1], [null, 1], [null, 1]])
  await runTerms(db, at('20:00'))
  expect(started.length).toBe(3)
})

it('tries a refused report again only after two hours', async () => {
  const { runTerms } = await import('../supabase/functions/_shared/autoTerms.ts')
  terms.length = 0; started.length = 0; refuse = true; hourly.requested_at = null
  await runTerms(db, at('09:00'))
  expect(terms[0].last_error).toBe('Amazon refused')
  refuse = false
  await runTerms(db, at('09:05'))
  expect(started).toEqual(['keywords'])
  ready = true
  for (const t of ['09:10', '09:15', '09:20', '09:25']) await runTerms(db, at(t))
  expect(started).toEqual(['keywords', 'searchTerms'])
  await runTerms(db, at('11:05'))
  expect(started).toEqual(['keywords', 'searchTerms', 'products'])
})
