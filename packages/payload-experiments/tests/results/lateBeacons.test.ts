import { expect, test } from 'vitest'
import { LATE_BEACON_GRACE_MS, resultsAreFinal } from '../../src/results/lateBeacons.js'
import { LATE_BEACON_GRACE_MS as DB_GRACE } from '../../src/db/snapshots.js'

test('the results page and the results run share one late-beacon grace', () => {
  expect(DB_GRACE).toBe(LATE_BEACON_GRACE_MS)
  expect(LATE_BEACON_GRACE_MS).toBe(24 * 60 * 60 * 1000)
})
test('results are final only when computed after the grace that follows the end', () => {
  const end = '2026-10-30T20:00:00.000Z'
  expect(resultsAreFinal(end, '2026-10-31T20:00:00.001Z')).toBe(true)
  expect(resultsAreFinal(end, '2026-10-31T20:00:00.000Z')).toBe(false)
  expect(resultsAreFinal(end, '2026-10-30T21:00:00.000Z')).toBe(false)
  expect(resultsAreFinal(null, '2026-11-30T21:00:00.000Z')).toBe(false)
  expect(resultsAreFinal(end, undefined)).toBe(false)
  expect(resultsAreFinal('not a date', '2026-11-30T21:00:00.000Z')).toBe(false)
})
