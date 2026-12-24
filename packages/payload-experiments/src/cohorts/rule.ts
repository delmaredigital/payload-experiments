import type { ArmKey, DocId } from '../types/contracts.js'

export type CohortRule = {
  kind: 'cohort'
  experiment: string
  phase: number | 'latest'
  arms: ArmKey[]
  goal?: { metricId: string; completed: boolean }
  include: boolean
}

export type FrozenCohortRule = Omit<CohortRule, 'phase'> & { phase: number; key: string }

export const COHORT_ARMS = ['control', 'variantA', 'variantB', 'variantC', 'holdout'] as const satisfies readonly ArmKey[]

export function isCohortRule(rule: unknown): rule is CohortRule | FrozenCohortRule {
  return typeof rule === 'object' && rule !== null && 'kind' in rule && rule.kind === 'cohort'
}

export function cohortRelationshipId(value: unknown): DocId | undefined {
  const id = value && typeof value === 'object' && 'id' in value ? value.id : value
  if (typeof id === 'string' && id.trim() || typeof id === 'number' && Number.isSafeInteger(id)) return id as DocId
}

/** Read either Payload's flattened array row or a rule already in domain form. */
export function readCohortRule(row: unknown): CohortRule | undefined {
  if (!isCohortRule(row)) return
  const fields = row as CohortRule & { sourceExperiment?: unknown; sourcePhase?: unknown; goalMetric?: unknown; goalCompleted?: unknown }
  const experiment = cohortRelationshipId(fields.sourceExperiment ?? fields.experiment)
  const phase = fields.sourcePhase ?? fields.phase ?? 'latest'
  const metric = cohortRelationshipId(fields.goalMetric ?? fields.goal?.metricId)
  if (metric === undefined && (fields.goalCompleted != null || fields.goal != null)) return
  const completed = fields.goalMetric != null
    ? fields.goalCompleted === 'completed' ? true : fields.goalCompleted === 'notCompleted' ? false : undefined
    : fields.goal?.completed
  if (experiment === undefined || phase !== 'latest' && !(typeof phase === 'number' && Number.isSafeInteger(phase) && phase > 0)
    || !Array.isArray(fields.arms) || !fields.arms.length || !fields.arms.every(arm => COHORT_ARMS.includes(arm))
    || metric !== undefined && typeof completed !== 'boolean') return
  return { kind: 'cohort', experiment: String(experiment), phase: phase as CohortRule['phase'], arms: [...fields.arms],
    ...(metric === undefined ? {} : { goal: { metricId: String(metric), completed: completed! } }), include: fields.include !== false }
}

export type StoredCohortRule = ReturnType<typeof writeCohortRule> & { id?: string }

export function writeCohortRule(rule: CohortRule) {
  return { kind: rule.kind, sourceExperiment: rule.experiment, sourcePhase: rule.phase === 'latest' ? null : rule.phase,
    arms: rule.arms, goalMetric: rule.goal?.metricId ?? null,
    goalCompleted: rule.goal ? rule.goal.completed ? 'completed' : 'notCompleted' : null, include: rule.include }
}
