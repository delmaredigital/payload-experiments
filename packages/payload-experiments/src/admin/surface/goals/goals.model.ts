import type { DocId, Status } from '../../../types/contracts.js'
import { GOALS_COPY } from '../../copy/goals.js'
import { displayStatus, type DisplayStatus } from '../../../testSurface/labels.js'

export interface Goal {
  id: DocId
  name: string
  slug: string
  source: string
  direction: 'increase' | 'decrease'
  attributionWindowHours?: number | null
  minSampleSize?: number | null
  guardrailThreshold?: number | null
  capping?: { type?: 'percentile' | 'absolute' | null; value?: number | null } | null
}
type Reference = DocId | { id: DocId } | null
export interface GoalUsageTest {
  id: DocId
  name: string
  status?: Status | null
  startedAt?: string | null
  metrics?: { primary?: Reference; secondary?: Reference[] | null; guardrails?: Reference[] | null } | null
}

/** Count each experiment once per goal, retaining the API's id types. */
export function goalUsage(tests: readonly GoalUsageTest[]): Map<DocId, number> {
  const byGoal = new Map<DocId, Set<DocId>>()
  for (const test of tests) {
    const references = [test.metrics?.primary, ...(test.metrics?.secondary ?? []), ...(test.metrics?.guardrails ?? [])]
    for (const reference of references) {
      const id = reference && typeof reference === 'object' ? reference.id : reference
      if (id == null) continue
      const used = byGoal.get(id) ?? new Set<DocId>()
      used.add(test.id)
      byGoal.set(id, used)
    }
  }
  return new Map([...byGoal].map(([id, tests]) => [id, tests.size]))
}

export { clickGoalSlug as goalSlug } from '../../../goals/picker/clickGoalPicker.model.js'

const referenceId = (reference: Reference | undefined) => reference && typeof reference === 'object' ? reference.id : reference
const usageLabels = GOALS_COPY.roles

/** One row per readable test returned by the API, retaining every role. The status is the one the Tests list shows (a scheduled start reads "Scheduled"). */
export function goalUsageRows(tests: readonly GoalUsageTest[], goalId: DocId, now = Date.now()) {
  const rows = new Map<DocId, { id: DocId; name: string; roles: string[]; status?: DisplayStatus }>()
  for (const test of tests) {
    const roles = [
      ...(referenceId(test.metrics?.primary) === goalId ? [usageLabels.primary] : []),
      ...(test.metrics?.secondary?.some(reference => referenceId(reference) === goalId) ? [usageLabels.secondary] : []),
      ...(test.metrics?.guardrails?.some(reference => referenceId(reference) === goalId) ? [usageLabels.guardrails] : []),
    ]
    if (!roles.length) continue
    const previous = rows.get(test.id)
    rows.set(test.id, { id: test.id, name: test.name,
      roles: [...new Set([...(previous?.roles ?? []), ...roles])], status: test.status ? displayStatus({ status: test.status, startedAt: test.startedAt }, now) : undefined })
  }
  return [...rows.values()]
}

export function visibleGoalUsage<T>(rows: readonly T[], expanded: boolean): readonly T[] {
  return expanded ? rows : rows.slice(0, 5)
}
