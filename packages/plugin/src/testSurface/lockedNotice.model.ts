import type { Status } from '../types/contracts.js'
import type { EditableField } from '../types/admin.js'
import type { SectionId } from './surface/contracts.js'
import type { ExperimentKind } from '../types/contracts.js'
import { EDITABLE_BY_STATUS } from '../collections/experiments/editability.js'
import { LOCKED_MESSAGES } from './copy/common.js'

const sectionFields = { versions: 'arms', win: 'metrics', who: 'targeting', length: 'analysis', advanced: 'analysis' } as const

export function sectionLockNotice(status: Status, kind: ExperimentKind, section: SectionId): string | null {
  const field = section === 'what' ? kind === 'flag' || kind === 'code' ? 'flagPoint' : 'name' : sectionFields[section]
  const reason = lockedReason(status, field, EDITABLE_BY_STATUS)
  return reason && status === 'running' ? LOCKED_MESSAGES.running : reason
}

export function lockedReason(status: Status, field: string, table: Record<Status, readonly EditableField[]>): string | null {
  if (['slug', 'kind', 'unitType', 'layer'].includes(field)) return LOCKED_MESSAGES.creation
  if (table[status].some(editable => editable === field)) return null
  if (status === 'running') {
    if (field === 'allocation') return LOCKED_MESSAGES.runningAllocation
    if (field === 'metrics') return LOCKED_MESSAGES.runningMetrics
    return LOCKED_MESSAGES.running
  }
  if (status === 'decided') return LOCKED_MESSAGES.decided
  if (status === 'archived') return LOCKED_MESSAGES.archived
  return LOCKED_MESSAGES.other
}
