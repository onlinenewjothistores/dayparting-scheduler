import type { ReactNode } from 'react'

export default function Tag({ tone, children }: { tone: 'own' | 'competitor'; children: ReactNode }) {
  const colour = tone === 'own' ? 'border-blue-300 bg-blue-50 text-blue-900' : 'border-orange-300 bg-orange-50 text-orange-900'
  return <span className={`rounded border px-1.5 text-xs whitespace-nowrap ${colour}`}>{children}</span>
}

/** A dot in the product's colour, with the name beside it. Unknown colour names get a grey dot. */
export function Colour({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap">
      <span aria-hidden className="size-2.5 rounded-full border border-slate-400"
        style={{ background: CSS.supports('color', name.replace(/\s/g, '')) ? name.replace(/\s/g, '') : '#cbd5e1' }} />
      {name}
    </span>
  )
}
