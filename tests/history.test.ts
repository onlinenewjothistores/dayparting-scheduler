import { expect, it } from 'vitest'
import { groupHistory, type Entry } from '../src/lib/history.ts'

const row = (id: number, at: string, over: Partial<Entry> = {}): Entry =>
  ({ id, created_at: `2026-12-31T${at}+05:30`, campaign_name: 'A', old_bid: 4, new_bid: 5, note: 'LIVE: X', status: 'success', error: null, attempts: 1, ...over })

it('turns one run into one line, keeping live, practice and failures apart', () => {
  const g = groupHistory([
    row(5, '10:45:20'), row(4, '10:45:02'),
    row(3, '10:40:10', { old_bid: 5, new_bid: 4 }),
    row(2, '10:40:05', { status: 'failed', error: 'refused' }),
    row(1, '10:30:00', { old_bid: null, new_bid: null, note: 'LIVE: campaign turned back on' }),
  ])
  expect(g.map((x) => x.title)).toEqual(['2 bids raised', '1 bid lowered', '1 bid raised', 'Campaign turned back on'])
  expect(g.map((x) => x.failed)).toEqual([false, false, true, false])
})
