export interface Entry {
  id: number; created_at: string; campaign_name: string; old_bid: number | null; new_bid: number | null
  note: string; status: 'simulated' | 'success' | 'failed'; error: string | null; attempts: number
}
export interface Group { key: number; at: string; campaign: string; live: boolean; failed: boolean; title: string; rows: Entry[] }

const isBid = (e: Entry) => e.old_bid !== null && e.new_bid !== null && Number(e.old_bid) !== Number(e.new_bid)
export const detail = (e: Entry) => e.note.replace(/^LIVE:? /, '')

function titleOf(rows: Entry[]) {
  const bids = rows.filter(isBid)
  if (bids.length < 2 && rows.length === 1) {
    const e = rows[0]
    if (!isBid(e)) return detail(e).replace(/^./, (c) => c.toUpperCase())
    return `1 bid ${Number(e.new_bid) > Number(e.old_bid) ? 'raised' : 'lowered'}`
  }
  const up = bids.filter((e) => Number(e.new_bid) > Number(e.old_bid)).length
  const down = bids.length - up
  const other = rows.length - bids.length
  return [up && `${up} bid${up > 1 ? 's' : ''} raised`, down && `${down} bid${down > 1 ? 's' : ''} lowered`,
    other && `${other} other change${other > 1 ? 's' : ''}`].filter(Boolean).join(', ')
}

/** Rows written in one run for one campaign become one line. Rows arrive newest first. */
export function groupHistory(entries: Entry[]): Group[] {
  const groups: Group[] = []
  for (const e of entries) {
    const live = e.status !== 'simulated'
    const failed = e.status === 'failed'
    const g = groups[groups.length - 1]
    if (g && g.campaign === e.campaign_name && g.live === live && g.failed === failed &&
      Date.parse(g.at) - Date.parse(e.created_at) < 90_000) g.rows.push(e)
    else groups.push({ key: e.id, at: e.created_at, campaign: e.campaign_name, live, failed, title: '', rows: [e] })
  }
  for (const g of groups) g.title = titleOf(g.rows)
  return groups
}

/** With older rows still unread, the oldest group may be cut in half, so it is held back. */
export function completeGroups(rows: Entry[], more: boolean): Group[] {
  const groups = groupHistory(rows)
  return more && groups.length > 1 ? groups.slice(0, -1) : groups
}
