import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { ReadinessCode } from '../../src/transitions/checkStart.js'

const codes = [
  'weights-total', 'control-count', 'control-first', 'holdout-count', 'holdout-last', 'variant-count',
  'invalid-key', 'duplicate-key', 'slot-required', 'duplicate-slot',
  'invalid-status', 'no-planned-duration', 'no-primary-metric', 'no-reach-per-day', 'page-no-targets', 'page-in-use', 'page-target-unpublished', 'page-targets-unchecked', 'page-user-unit',
  'nested-tests', 'goal-in-some-versions', 'placement-unchecked', 'placement-unpublished', 'duplicate-version-row', 'interacting-tests',
  'version-identical', 'version-same-address', 'unknown-collection',
  'version-page-unavailable', 'version-page-unchecked',
  'block-path-rule', 'cohort-source-invalid', 'cohort-cycle', 'cohort-source-open', 'cohort-lookup-missing', 'cohort-build-timeout',
  'flag-no-point', 'flag-params-invalid', 'flag-point-busy', 'flag-placement-missing', 'no-placements', 'placement-removed', 'empty-slot', 'make-content-unsupported',
  'layer-unit-mismatch', 'layer-full', 'unknown-metric-source', 'unit-source-mismatch', 'undeclared-targeting-key', 'invalid-targeting-rule',
] as const satisfies readonly ReadinessCode[]
// Also fail compilation if the public union grows beyond the hand-maintained list.
const exhaustive: Record<Exclude<ReadinessCode, typeof codes[number]>, never> = {} satisfies Record<Exclude<ReadinessCode, typeof codes[number]>, never>

test('ReadinessCode lists exactly the literal predicates and ARM_CHECK_ORDER (50 including health)', () => {
  const source = readFileSync(new URL('../../src/transitions/checkStart.ts', import.meta.url), 'utf8')
  const literals = [...source.matchAll(/\badd\('([^']+)'/g)].map(match => match[1])
  const order = source.match(/ARM_CHECK_ORDER[^=]*=\s*\[([\s\S]*?)\]/)![1]!
  const cohorts = readFileSync(new URL('../../src/cohorts/readiness.ts', import.meta.url), 'utf8')
  const cohortCodes = [...cohorts.matchAll(/code: '([^']+)'/g)].map(match => match[1])
  const arms = [...order.matchAll(/'([^']+)'/g)].map(match => match[1])
  expect(literals).toHaveLength(31)
  expect(arms).toHaveLength(10)
  expect(new Set([...literals, ...arms, ...cohortCodes, 'placement-unchecked', 'version-identical', 'version-page-unavailable', 'version-page-unchecked', 'cohort-build-timeout'])).toEqual(new Set(codes))
  expect(new Set(codes).size).toBe(50)
  expect(exhaustive).toEqual({})
}, 5_000) // Measured 1.663 ms locally; cap exceeds 3×.
