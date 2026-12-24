import { expect, test } from 'vitest'
import { cohortKey } from '../../src/cohorts/key.js'
import type { CohortRule } from '../../src/cohorts/rule.js'

test('membership keys identify the source round, arms and goal independently of inclusion', () => {
  const rule = { kind: 'cohort', experiment: '7', phase: 2, arms: ['control', 'variantA'], include: true } satisfies CohortRule
  const key = cohortKey(rule)
  expect(key).toMatch(/^[0-9a-f]{16}$/)
  expect(cohortKey({ ...rule, experiment: 7, arms: [...rule.arms].reverse(), include: false })).toBe(key)
  expect(cohortKey({ ...rule, phase: 1 })).not.toBe(key)
  expect(cohortKey({ ...rule, arms: ['control'] })).not.toBe(key)
  expect(cohortKey({ ...rule, goal: { metricId: '1', completed: true } })).not.toBe(key)
})
