import { expect, it } from 'vitest'
import { deliveryWarning } from '../src/lib/delivery.ts'

const c = (delivery: string, reasons: string[] = [], state = 'ENABLED') => deliveryWarning({ state, delivery, reasons })

it('warns only for a switched on campaign that Amazon is not showing', () => {
  expect(c('DELIVERING')).toBeNull()
  expect(c('')).toBeNull()
  expect(c('NOT_DELIVERING', ['CAMPAIGN_OUT_OF_BUDGET'], 'PAUSED')).toBeNull()
  expect(c('NOT_DELIVERING', ['CAMPAIGN_OUT_OF_BUDGET'])).toMatch(/^Out of budget.*campaign out of budget/)
  expect(c('NOT_DELIVERING', ['ADVERTISER_PAYMENT_FAILURE'])).toMatch(/^Payment or balance problem/)
  expect(c('NOT_DELIVERING', ['SOMETHING_NEW'])).toMatch(/^Not delivering.*something new/)
})

it('says when the whole ad account or the portfolio is the limit', () => {
  expect(c('NOT_DELIVERING', ['ADVERTISER_OUT_OF_BUDGET'])).toMatch(/^Your whole Amazon ad account/)
  expect(c('NOT_DELIVERING', ['PORTFOLIO_OUT_OF_BUDGET'])).toMatch(/^The portfolio/)
  expect(c('NOT_DELIVERING', ['ADVERTISER_OUT_OF_POSTPAY_CREDIT_LIMIT'])).toMatch(/^Payment or balance/)
})
