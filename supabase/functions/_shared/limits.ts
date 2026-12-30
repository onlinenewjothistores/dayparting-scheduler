import { MIN_BID } from './engine.ts'

/** Highest bid a manual edit may set until you choose another. */
export const DEFAULT_MAX_BID = 15
/** An increase above this share of the current bid needs a second confirmation. */
export const LARGE_INCREASE = 0.5

export const isLargeIncrease = (before: number, after: number) =>
  after > before && (!(before > 0) || after > before * (1 + LARGE_INCREASE) + 1e-9)

/** Why a manual bid change is not allowed, or ''. Lowering a high bid is always possible. */
export function bidProblem(before: number, after: number, maxBid: number, confirmedLarge: boolean): string {
  if (!(after >= MIN_BID)) return `A bid must be at least ₹${MIN_BID}`
  if (after > maxBid && after > before) return `A bid cannot be above your maximum of ₹${maxBid}`
  if (isLargeIncrease(before, after) && !confirmedLarge) return 'This is a large increase and needs a second confirmation'
  return ''
}
