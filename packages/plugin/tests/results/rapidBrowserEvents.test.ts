import { expect, test } from 'vitest'
import { rapidBrowserEvents } from '../../src/results/health.js'

const comparedArms = new Set(['control', 'variantA'])

function group(arm: string, rapid: number, older: number, unknown = 0) {
  return Array.from({ length: rapid + older + unknown }, (_, index) => ({
    arm, unitAgeMs: index < rapid ? 5_000 : index < rapid + older ? 5_001 : undefined,
  }))
}

test.each([
  ['ordinary conversion activity', [4, 36], [6, 34], false],
  ['immediate pageviews in both groups', [38, 2], [40, 0], false],
  ['uneven rapid activity', [4, 36], [30, 10], true],
  ['the exact rate and gap thresholds', [2, 38], [10, 30], true],
  ['a gap below the threshold', [3, 37], [10, 30], false],
  ['too few known ages', [0, 29], [29, 0], false],
  ['mostly unknown ages', [4, 36], [30, 10, 41], false],
  ['unknown ages in half of each group', [4, 36, 40], [30, 10, 40], true],
] as const)('%s', (_name, control, variant, expected) => {
  expect(rapidBrowserEvents(comparedArms, [
    ...group('control', control[0], control[1], control[2]), ...group('variantA', variant[0], variant[1], variant[2]), ...group('holdout', 40, 0),
  ])).toBe(expected)
})
