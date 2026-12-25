// CORE-16 README: allow late beacons for 24 hours after a phase ends, then keep
// its final snapshot frozen. This is internal scheduling policy, not public API.
// Kept free of imports so the results page can tell when a round's results are final.
export const LATE_BEACON_GRACE_MS = 24 * 60 * 60 * 1000

/** A round's results are final once a snapshot was computed after the late-beacon grace that follows its end. */
export function resultsAreFinal(endedAt: string | null | undefined, computedAt: string | null | undefined): boolean {
  if (!endedAt || !computedAt) return false
  const end = Date.parse(endedAt), computed = Date.parse(computedAt)
  return Number.isFinite(end) && Number.isFinite(computed) && computed > end + LATE_BEACON_GRACE_MS
}
