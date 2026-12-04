import type { CohortRule } from '../../cohorts/rule.js'
import type { CohortSourceOption } from '../../types/endpoints.js'
import { COHORT_EDITOR, cohortReviewLabel } from '../copy/cohorts.js'

export function selectedCohortRound(source: CohortSourceOption | undefined, phase: CohortRule['phase']) {
  return phase === 'latest' ? source?.rounds[0] : source?.rounds.find(round => round.phase === phase)
}

export function cohortSize(rule: CohortRule, source: CohortSourceOption | undefined): number | undefined {
  const estimate = selectedCohortRound(source, rule.phase)?.estimate
  if (!estimate || !rule.arms.length) return
  let total = 0
  for (const key of rule.arms) {
    const arm = estimate.perArm[key]
    if (!arm) return
    if (!rule.goal) { total += arm.exposed; continue }
    const converters = arm.converters[rule.goal.metricId]
    if (converters === undefined) return
    total += rule.goal.completed ? converters : Math.max(0, arm.exposed - converters)
  }
  return total
}

export function audienceReview(entries: Array<{ include: boolean; size?: number }>, minExposuresPerArm: number, comparedVersions: number) {
  const sizes = entries.flatMap(({ include, size }) => include && size !== undefined ? [size] : [])
  return { lines: sizes.map(cohortReviewLabel), ...(sizes.some(size => size < minExposuresPerArm * comparedVersions)
    ? { warning: COHORT_EDITOR.tooSmall } : {}) }
}
