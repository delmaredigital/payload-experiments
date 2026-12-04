import { createHash } from 'node:crypto'
import type { CohortRule } from './rule.js'

type KeyRule = Omit<CohortRule, 'phase' | 'experiment' | 'goal'> & {
  phase: number
  experiment: string | number
  goal?: { metricId: string | number; completed: boolean }
}

/** Server-only key. Object fields are emitted in lexical order at both levels. */
export function cohortKey(rule: KeyRule): string {
  const canonical = JSON.stringify({
    arms: [...rule.arms].sort(),
    experiment: String(rule.experiment),
    goal: rule.goal ? { completed: rule.goal.completed, metricId: String(rule.goal.metricId) } : null,
    phase: rule.phase,
  })
  return createHash('sha256').update('xp:cohort:' + canonical).digest('hex').slice(0, 16)
}
