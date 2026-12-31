/** What to warn about when a live campaign is switched on but Amazon is not showing its ads. */
export interface Delivery { state: string; delivery: string; reasons: string[] }

export function deliveryWarning(c: Delivery): string | null {
  if (c.state !== 'ENABLED') return null
  const all = [c.delivery, ...c.reasons].join(' ')
  const why = c.reasons.map((r) => r.toLowerCase().replaceAll('_', ' ')).join(', ')
  const said = why ? ` Amazon says: ${why}.` : ''
  if (/PAYMENT|BILLING|FUND|BALANCE|CREDIT_CARD/.test(all)) return `Payment or balance problem. Check billing in Amazon Ads.${said}`
  if (/OUT_OF_BUDGET|BUDGET_EXCEEDED/.test(all)) return `Out of budget. Ads stop until there is budget again.${said}`
  if (c.delivery && c.delivery !== 'DELIVERING') return `Not delivering. Check this campaign in Amazon Ads.${said}`
  return null
}
