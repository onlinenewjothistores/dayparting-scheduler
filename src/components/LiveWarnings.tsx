import { useEffect, useState } from 'react'
import { deliveryWarning, type Delivery } from '../lib/delivery.ts'
import { callFunction, supabase } from '../lib/supabase.ts'
import { loadLive } from './LivePanel.tsx'
import { Notice } from './ui.tsx'

/** Red warnings on every page for live campaigns that Amazon is not showing. Read only. */
export default function LiveWarnings() {
  const [list, setList] = useState<{ name: string; text: string }[]>([])
  useEffect(() => {
    let alive = true
    async function read() {
      try {
        const trials = await loadLive()
        if (!trials.length) { if (alive) setList([]); return }
        const [{ data }, amazon] = await Promise.all([
          supabase.from('campaigns').select('id, name').in('id', trials.map((t) => t.campaign_id)),
          callFunction<{ campaigns: (Delivery & { id: string; name: string })[] }>('campaigns', { action: 'list' }),
        ])
        const names = new Set((data ?? []).map((c) => c.name))
        const found = amazon.campaigns.filter((c) => names.has(c.name))
          .flatMap((c) => { const text = deliveryWarning(c); return text ? [{ name: c.name, text }] : [] })
        if (alive) setList(found)
      } catch {
        if (alive) setList([{ name: 'Live campaigns', text: 'Their delivery could not be checked just now. Look in Amazon Ads.' }])
      }
    }
    read()
    const timer = setInterval(read, 5 * 60_000)
    window.addEventListener('live-changed', read)
    return () => { alive = false; clearInterval(timer); window.removeEventListener('live-changed', read) }
  }, [])
  return <>{list.map((w) => <Notice key={w.name} kind="error"><strong>{w.name}</strong>: {w.text}</Notice>)}</>
}
