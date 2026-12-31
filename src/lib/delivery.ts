/** What to warn about when a live campaign is switched on but Amazon is not showing its ads. */
export interface Delivery { state: string; delivery: string; reasons: string[] }

export function deliveryWarning(c: Delivery): string | null {
  if (c.state !== 'ENABLED') return null
  const all = [c.delivery, ...c.reasons].join(' ')
  const why = c.reasons.map((r) => r.toLowerCase().replaceAll('_', ' ')).join(', ')
  const said = why ? ` Amazon says: ${why}.` : ''
  if (/PAYMENT|BILLING|FUND|BALANCE|CREDIT_CARD|CREDIT_LIMIT/.test(all)) return `Payment or balance problem. Check billing in Amazon Ads.${said}`
  if (/ADVERTISER_OUT_OF_(POSTPAY_MONTHLY_)?BUDGET/.test(all))
    return `Your whole Amazon ad account is out of budget, not only this campaign. In Amazon Ads, check Billing and the account budget or spend limit.${said}`
  if (/PORTFOLIO_OUT_OF_BUDGET/.test(all)) return `The portfolio is out of budget. Check the portfolio budget in Amazon Ads.${said}`
  if (/OUT_OF_BUDGET|BUDGET_EXCEEDED/.test(all)) return `Out of budget. Ads stop until there is budget again.${said}`
  if (c.delivery && c.delivery !== 'DELIVERING') return `Not delivering. Check this campaign in Amazon Ads.${said}`
  return null
}
