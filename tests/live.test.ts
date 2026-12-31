import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { connect } from '../supabase/functions/_shared/amazonLive.ts'
import { DEFAULTS } from '../supabase/functions/_shared/engine.ts'
import { liveBid, runTrial, type Amazon, type LiveStore, type Rules, type Trial } from '../supabase/functions/_shared/live.ts'

const slot = { start: '18:00', end: '22:00', action: 'increase' as const, percent: 20 }
const rules: Rules = { ...DEFAULTS, base_bid: 4, max_bid: 6, daily_budget: 50, start_date: '2026-12-01', end_date: '2026-12-31', slots: [slot], state: 'active' }
const at = (t: string, d = '2026-12-30') => new Date(`${d}T${t}:00+05:30`)

function world(state: 'ENABLED' | 'PAUSED' = 'ENABLED') {
  const bids: Record<string, number> = { G: 4, K: 5.5, HIGH: 20 }
  const campaign = { state }
  const calls: string[] = []
  const logs: string[] = []
  let refuse = ''
  let removed = false
  const trial: Trial = { user_id: 'u', campaign_id: 'c', amazon_campaign_id: 'A', campaign_name: 'n', wanted: true, paused_by_app: false, items: {} }
  const amazon: Amazon = {
    campaigns: async () => [{ id: 'A', state: campaign.state, budget: 50 } as never],
    details: async () => ({ ads: [], adGroups: [{ id: 'G', name: 'g', state: 'ENABLED', bid: bids.G }],
      targets: ['K', 'HIGH'].map((id) => ({ id, adGroupId: 'G', label: id, match: 'EXACT', negative: false, state: 'ENABLED' as const, bid: bids[id] })) }),
    change: async (ch) => {
      calls.push(`${ch.id}:${ch.state}`)
      campaign.state = ch.state!
    },
    setBids: async (_, __, list) => {
      const refused = new Map<string, string>()
      for (const { id, bid } of list) {
        if (id === refuse) { refused.set(id, 'refused'); continue }
        calls.push(`${id}:${bid}`)
        bids[id as keyof typeof bids] = bid
      }
      return refused
    },
  }
  const store: LiveStore = { save: async () => {}, remove: async () => { removed = true }, log: async (_, ...e) => { logs.push(...e.map((x) => x.note)) } }
  return { bids, campaign, calls, logs, trial, run: (when: Date, list = [rules]) => runTrial(trial, list, amazon, store, when),
    refuse: (id: string) => { refuse = id }, removed: () => removed }
}

describe('live trial', () => {
  it('never goes above the maximum and never lowers a bid when going up', () => {
    expect([liveBid(4, 6, slot), liveBid(5.5, 6, slot), liveBid(20, 6, slot), liveBid(4, 6, null)]).toEqual([4.8, 6, 20, 4])
    expect(liveBid(1.2, 6, { ...slot, action: 'decrease', percent: 90 })).toBe(1)
  })

  it('raises, does not stack, and puts the originals back after the slot', async () => {
    const w = world()
    await w.run(at('18:05'))
    expect(w.bids).toEqual({ G: 4.8, K: 6, HIGH: 20 })
    await w.run(at('18:10'))
    expect(w.calls.length).toBe(2)
    await w.run(at('22:05'))
    expect(w.bids).toEqual({ G: 4, K: 5.5, HIGH: 20 })
    expect(w.removed()).toBe(false)
  })

  it('switched off: restores and removes itself', async () => {
    const w = world()
    await w.run(at('18:05'))
    w.trial.wanted = false
    await w.run(at('18:10'))
    expect([w.bids.G, w.bids.K, w.removed()]).toEqual([4, 5.5, true])
  })

  it('restores when the schedule has ended or was stopped', async () => {
    const w = world()
    await w.run(at('18:05'))
    await w.run(at('18:10'), [{ ...rules, state: 'stopping' }])
    expect([w.bids.G, w.removed()]).toEqual([4, true])
  })

  it('turns off in the off hours and on again, even if you had paused it', async () => {
    const w = world()
    await w.run(at('00:30'))
    expect(w.campaign.state).toBe('PAUSED')
    await w.run(at('03:05'))
    expect(w.campaign.state).toBe('ENABLED')
    const mine = world('PAUSED')
    await mine.run(at('00:30'))
    expect(mine.campaign.state).toBe('PAUSED')
    await mine.run(at('03:05'))
    expect(mine.campaign.state).toBe('ENABLED')
  })

  it('leaves a paused campaign alone when off and on is not ticked, or once live is stopped', async () => {
    const manual = world('PAUSED')
    await manual.run(at('12:00'), [{ ...rules, auto_off: false }])
    expect(manual.campaign.state).toBe('PAUSED')
    const stopped = world('PAUSED')
    stopped.trial.wanted = false
    await stopped.run(at('12:00'))
    expect([stopped.campaign.state, stopped.removed()]).toEqual(['PAUSED', true])
  })

  it('keeps trying to restore when Amazon refuses, and records it', async () => {
    const w = world()
    await w.run(at('18:05'))
    w.trial.wanted = false
    w.refuse('K')
    await w.run(at('18:10'))
    expect([w.bids.G, w.bids.K, w.removed()]).toEqual([4, 6, false])
    expect(w.logs.some((l) => l.includes('failed'))).toBe(true)
    w.refuse('')
    await w.run(at('18:15'))
    expect([w.bids.K, w.removed()]).toEqual([5.5, true])
  })

  it('takes a bid you edit by hand as the new original', async () => {
    const w = world()
    await w.run(at('18:05'))
    w.bids.G = 3
    await w.run(at('18:10'))
    expect(w.bids.G).toBe(3.6)
    await w.run(at('22:05'))
    expect(w.bids.G).toBe(3)
  })

  const many = (n: number) => {
    const bids = new Map(Array.from({ length: n }, (_, i) => [`K${i}`, 4]))
    const sizes: number[] = []
    const campaign: { state: 'ENABLED' | 'PAUSED' } = { state: 'ENABLED' }
    const trial: Trial = { user_id: 'u', campaign_id: 'c', amazon_campaign_id: 'A', campaign_name: 'n', wanted: true, paused_by_app: false, items: {} }
    const amazon: Amazon = {
      campaigns: async () => [{ id: 'A', state: campaign.state, budget: 50 } as never],
      details: async () => ({ ads: [], adGroups: [], targets: [...bids].map(([id, bid]) => ({ id, adGroupId: 'G', label: id, match: 'EXACT', negative: false, state: 'ENABLED' as const, bid })) }),
      change: async (ch) => { campaign.state = ch.state! },
      setBids: async (_, __, list) => { sizes.push(list.length); list.forEach((b) => bids.set(b.id, b.bid)); return new Map() },
    }
    const errors: (string | null)[] = []
    const store: LiveStore = { save: async (_, e) => { errors.push(e) }, remove: async () => {}, log: async () => {} }
    return { bids, sizes, campaign, errors, run: (when: Date) => runTrial(trial, [rules], amazon, store, when) }
  }

  it('sends 402 bids in groups of 100 and restores them all', async () => {
    const w = many(402)
    await w.run(at('18:05'))
    expect(w.sizes).toEqual([100, 100, 100, 100, 2])
    expect(new Set(w.bids.values())).toEqual(new Set([4.8]))
    await w.run(at('22:05'))
    expect(new Set(w.bids.values())).toEqual(new Set([4]))
  })

  it('over the limit: no bid changes, but off and on still work', async () => {
    const w = many(501)
    await w.run(at('00:30'))
    expect(w.campaign.state).toBe('PAUSED')
    await w.run(at('18:05'))
    expect([w.campaign.state, w.sizes]).toEqual(['ENABLED', []])
    expect(w.errors.at(-1)).toMatch(/501/)
  })
})

it('SQL 007: the website can read its own trial but cannot change it', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-00000000000a'::uuid $$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
    create table public.campaigns (id uuid primary key);
    insert into auth.users values (auth.uid()); insert into public.campaigns values (auth.uid());`)
  await db.exec(readFileSync('supabase/migrations/007_live_trial.sql', 'utf8'))
  const add = `insert into public.live_trial (user_id, campaign_id, amazon_campaign_id) values (auth.uid(), auth.uid(), 'A')`
  await db.exec('set role authenticated')
  await expect(db.exec(add)).rejects.toThrow(/permission/)
  await db.exec('reset role; set role service_role')
  await db.exec(`grant usage on schema auth to service_role; grant execute on function auth.uid() to service_role`).catch(() => {})
  await db.exec('reset role'); await db.exec(add)
  await expect(db.exec(add)).rejects.toThrow(/duplicate/)
  await db.exec('set role authenticated')
  expect((await db.query('select * from public.live_trial')).rows.length).toBe(1)
  await expect(db.exec('update public.live_trial set wanted = false')).rejects.toThrow(/permission/)
}, 60000)

it('grouped update: only what Amazon lists as done counts as done', async () => {
  const sent: { url: string; body: string }[] = []
  const http = (async (url: string, init: { body: string }) => {
    const update = String(url).includes('/adsApi/')
    if (update) sent.push({ url: String(url), body: init.body })
    return new Response(JSON.stringify(update
      ? { success: [{ index: 0 }], error: [{ index: 1, errors: [{ message: 'too low' }] }] }
      : { access_token: 't' }), { status: update ? 207 : 200 })
  }) as typeof fetch
  const amazon = await connect({ region: 'EU', profileId: 'P', clientId: 'c', clientSecret: 's', refreshToken: 'r' } as never, http)
  const refused = await amazon.setBids('A', 'target', [{ id: 'K1', bid: 5 }, { id: 'K2', bid: 6 }, { id: 'K3', bid: 7 }])
  expect([...refused]).toEqual([['K2', 'too low'], ['K3', 'no reason given']])
  expect(sent[0].url).toContain('update/targets')
  expect(JSON.parse(sent[0].body).targets[0]).toEqual({ targetId: 'K1', bid: { bid: 5 } })
})
