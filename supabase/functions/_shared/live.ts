// The live trial: applies one campaign's schedule to its real bids on Amazon.
// Every change is worked out from the bid saved before the first one, so nothing stacks.
import type { Change, LiveCampaign, LiveDetails } from './amazonLive.ts'
import { evaluate, istNow, MIN_BID, round2, validate, type ScheduleRules, type Slot } from './engine.ts'

/** More bids than this is too many for a trial. */
export const MAX_ITEMS = 40

export interface Item { kind: 'adGroup' | 'target'; label: string; original: number; set: number | null; pending: number | null }
export interface Trial {
  user_id: string; campaign_id: string; amazon_campaign_id: string; campaign_name: string
  wanted: boolean; paused_by_app: boolean; items: Record<string, Item>
}
export type Rules = ScheduleRules & { state: 'active' | 'stopping' | 'stopped' | 'ended' }

export interface Amazon {
  campaigns(): Promise<LiveCampaign[]>
  details(campaignId: string): Promise<LiveDetails>
  change(ch: Change, limits?: { maxBid?: number; confirmedLarge?: boolean }): Promise<unknown>
}
export interface LiveStore {
  save(t: Trial, error: string | null): Promise<void>
  remove(t: Trial): Promise<void>
  log(t: Trial, entry: { note: string; old?: number; next?: number; error?: string }): Promise<void>
}

/** The bid for one keyword or ad group. Going up never passes the maximum, and never lowers a bid. */
export function liveBid(original: number, max: number, slot: Slot | null): number {
  if (!slot || slot.action === 'none') return original
  const change = slot.amount !== undefined ? slot.amount : (original * slot.percent) / 100
  if (slot.action === 'increase') return Math.max(original, Math.min(round2(original + change), max))
  return Math.min(original, Math.max(MIN_BID, round2(original - change)))
}

export async function runTrial(t: Trial, schedules: Rules[], amazon: Amazon, store: LiveStore, at = new Date()): Promise<void> {
  const now = istNow(at)
  // Only a saved, running, valid schedule for today may change anything. Otherwise: put it all back.
  const rules = t.wanted ? schedules.find((r) => r.state === 'active' && r.start_date <= now.date && r.end_date >= now.date) : undefined
  const problems = rules ? validate(rules) : []
  const target = rules && !problems.length ? evaluate(rules, now) : null
  const off = !!target?.off
  const slot = target && !off && target.daySelected ? target.slot : null
  const errors: string[] = problems.length ? [`Schedule not applied: ${problems.join(' ')}`] : []

  const campaign = (await amazon.campaigns()).find((c) => c.id === t.amazon_campaign_id)
  if (!campaign) throw new Error('The campaign is no longer enabled or paused on Amazon')
  const details = await amazon.details(campaign.id)
  const found = [
    ...details.adGroups.map((g) => ({ kind: 'adGroup' as const, id: g.id, label: `Ad group ${g.name}`, state: g.state, bid: g.bid })),
    ...details.targets.filter((x) => !x.negative).map((x) => ({ kind: 'target' as const, id: x.id, label: x.label, state: x.state, bid: x.bid })),
  ].filter((x) => x.state !== 'ARCHIVED' && x.bid !== null)
  if (rules && found.length > MAX_ITEMS) throw new Error(`This campaign has ${found.length} bids. The trial allows ${MAX_ITEMS}.`)

  const attempt = async (what: string, run: () => Promise<void>) => {
    try { await run() }
    catch (e) {
      const message = `${what}: ${(e as Error).message}`.slice(0, 500)
      errors.push(message)
      await store.log(t, { note: 'LIVE change failed; will try again', error: message }).catch(() => {})
    }
  }

  for (const x of found) {
    const current = x.bid as number
    let item = t.items[x.id]
    if (!item) {
      if (!target) continue // never touched, and nothing to apply
      item = { kind: x.kind, label: x.label, original: current, set: null, pending: null }
    }
    // A bid that is neither the original nor one of ours was edited by hand: respect it.
    if (current !== item.original && current !== item.set && current !== item.pending)
      item = { ...item, original: current, set: null, pending: null }
    const wanted = target ? liveBid(item.original, rules!.max_bid, slot) : item.original
    t.items[x.id] = item
    if (wanted === current) continue
    await attempt(x.label, async () => {
      t.items[x.id] = { ...item, pending: wanted }
      await store.save(t, null) // written down BEFORE Amazon is called
      await amazon.change({ kind: x.kind, id: x.id, campaignId: campaign.id, bid: wanted },
        { maxBid: Math.max(rules?.max_bid ?? 0, item.original), confirmedLarge: true })
      t.items[x.id] = { ...item, set: wanted, pending: null }
      await store.save(t, null)
      await store.log(t, { note: `LIVE: ${x.label}`, old: current, next: wanted })
    })
  }

  const turn = (state: 'ENABLED' | 'PAUSED') => amazon.change({ kind: 'campaign', id: campaign.id, campaignId: campaign.id, state })
  if (off && campaign.state === 'ENABLED') {
    await attempt('Turn off', async () => {
      t.paused_by_app = true
      await store.save(t, null)
      await turn('PAUSED')
      await store.log(t, { note: 'LIVE: campaign turned off' })
    })
  } else if (!off && (t.paused_by_app || (campaign.state === 'PAUSED' && rules?.auto_off && target?.daySelected))) {
    // While live with "off and on automatically" ticked, the schedule decides: on hours mean on,
    // whoever paused it. Otherwise only a campaign this app turned off is turned back on.
    await attempt('Turn on', async () => {
      if (campaign.state === 'PAUSED') await turn('ENABLED')
      t.paused_by_app = false
      await store.save(t, null)
      await store.log(t, { note: 'LIVE: campaign turned back on' })
    })
  }

  if (!target && !errors.length) {
    await store.log(t, { note: 'LIVE trial ended: original bids are back' })
    return store.remove(t)
  }
  await store.save(t, errors[0] ?? null)
}
