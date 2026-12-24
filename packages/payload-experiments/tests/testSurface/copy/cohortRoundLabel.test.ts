import { expect, test } from 'vitest'
import { cohortRoundLabel } from '../../../src/testSurface/copy/cohorts.js'

test('round dates read in the site time zone, not UTC', () => {
  // 02:00 UTC on Oct 4 is still Oct 3 in New York.
  const round = { phase: 2, startedAt: '2026-10-04T02:00:00Z', endedAt: '2026-10-25T02:00:00Z' }
  expect(cohortRoundLabel(round, 'America/New_York')).toBe('Round 2 · Oct 3–Oct 24')
  expect(cohortRoundLabel(round, 'UTC')).toBe('Round 2 · Oct 4–Oct 25')
  expect(cohortRoundLabel({ ...round, endedAt: null }, 'America/New_York')).toBe('Round 2 · Oct 3')
})
