import { cohortClosed } from './build.js'
import type { CohortSource } from '../db/cohorts.js'
import { timestampMs } from '../results/aggregate.js'
import type { DocId, TargetingRule } from '../types/contracts.js'
import { isCohortRule, readCohortRule, type CohortRule } from './rule.js'

export type CohortReadinessCode = 'cohort-source-invalid' | 'cohort-cycle' | 'cohort-source-open' | 'cohort-lookup-missing'
export const isCohortReadiness = (code: string): code is CohortReadinessCode => code.startsWith('cohort-') && code !== 'cohort-build-timeout'

export type CohortSourceIssue = 'source' | 'self' | 'round' | 'arms' | 'goal' | 'no-exposure' | 'retention' | 'invalid-rule'
type CohortFact = { source?: CohortSource; sourceName?: string; hasExposure?: boolean; cycle?: boolean }

export type CohortFacts = {
  proxyLookup: boolean
  now: Date
  cutoff: Date
  rules: Map<number, CohortFact>
}

function invalidSource(rule: CohortRule, fact: CohortFact | undefined, cutoff: Date): CohortSourceIssue | undefined {
  const phase = fact?.source?.phase
  if (!phase) return 'round'
  if (phase.phaseKind !== 'test') return 'round'
  if (phase.endedAt != null && timestampMs(phase.endedAt) < +cutoff) return 'retention'
  if (rule.arms.some(arm => !phase.arms.some(version => version.key === arm))) return 'arms'
  if (rule.goal && !phase.metricDefinitions?.some(metric => String(metric.metricId) === rule.goal!.metricId)) return 'goal'
  if (!fact?.hasExposure) return 'no-exposure'
}

export function checkCohorts(experiment: { id: DocId; targeting?: Array<TargetingRule | CohortRule> | null }, facts?: CohortFacts) {
  const checks: Array<{ code: CohortReadinessCode; ok: boolean; detail?: { rule: number; reason?: CohortSourceIssue } }> = []
  if (!facts?.proxyLookup && experiment.targeting?.some(isCohortRule)) {
    checks.push({ code: 'cohort-lookup-missing', ok: false })
    return checks
  }
  for (const [index, row] of (experiment.targeting ?? []).entries()) {
    if (!isCohortRule(row)) continue
    const rule = readCohortRule(row)
    const fact = facts?.rules.get(index)
    const reason = !rule ? 'invalid-rule' : rule.experiment === String(experiment.id) ? 'self'
      : !fact ? 'source' : invalidSource(rule, fact, facts!.cutoff)
    if (reason) checks.push({ code: 'cohort-source-invalid', ok: false, detail: { rule: index, reason } })
    if (fact?.cycle) checks.push({ code: 'cohort-cycle', ok: false, detail: { rule: index } })
    if (rule?.goal?.completed === false && fact?.source && !cohortClosed(fact.source.phase, facts!.now)) {
      checks.push({ code: 'cohort-source-open', ok: false, detail: { rule: index } })
    }
  }
  return checks
}
