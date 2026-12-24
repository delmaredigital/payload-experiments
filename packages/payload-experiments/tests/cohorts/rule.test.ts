import { expect, test } from 'vitest'
import { readCohortRule, writeCohortRule } from '../../src/cohorts/rule.js'
import { cohortRuleSummary } from '../../src/testSurface/copy/cohorts.js'

test('reads a stored cohort row and round-trips its membership criteria', () => {
  const rule = readCohortRule({ kind: 'cohort', sourceExperiment: { id: 7 }, sourcePhase: 2,
    arms: ['variantA'], goalMetric: 3, goalCompleted: 'completed', include: true })!
  expect(rule).toEqual({ kind: 'cohort', experiment: '7', phase: 2, arms: ['variantA'], goal: { metricId: '3', completed: true }, include: true })
  expect(readCohortRule(writeCohortRule(rule))).toEqual(rule)
  expect(cohortRuleSummary(rule, { experiment: 'Spring appeal', arms: { variantA: 'Version A' }, goal: 'Gave a gift' }))
    .toBe('People who saw Version A in Spring appeal (round 2) and completed Gave a gift')
})
