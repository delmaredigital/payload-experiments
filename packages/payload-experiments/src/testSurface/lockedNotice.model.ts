import type { Status } from '../types/contracts.js'
import type { EditableField } from '../types/admin.js'
import type { SectionId } from './surface/contracts.js'
import { EDITABLE_BY_STATUS } from '../collections/experiments/editability.js'
import { LOCKED_MESSAGES } from './copy/common.js'
import { displayStatus } from './labels.js'

const sectionFields = {
  what: ['name', 'hypothesis', 'flagPoint', 'pageCollection'],
  versions: ['arms'],
  win: ['metrics'],
  who: ['targeting', 'allocation'],
  length: ['analysis'],
  schedule: ['schedule'],
  advanced: ['analysis', 'exposurePolicy'],
} satisfies Record<SectionId, readonly [EditableField, ...EditableField[]]>

export function sectionLockNotice(status: Status, section: SectionId, startedAt?: string | null): string | null {
  const fields = sectionFields[section]
  if (displayStatus({ status, startedAt }) === 'scheduled') return LOCKED_MESSAGES.scheduled
  if (fields.some(field => EDITABLE_BY_STATUS[status].includes(field))) return null
  // The goal section shares the page's lock note while running or paused; "Add a goal" sits in the action bar.
  if (section === 'win' && (status === 'running' || status === 'paused')) return lockedReason(status, sectionFields.versions[0], EDITABLE_BY_STATUS, startedAt)
  return lockedReason(status, fields[0], EDITABLE_BY_STATUS, startedAt)
}

export function lockedReason(status: Status, field: string, table: Record<Status, readonly EditableField[]>, startedAt?: string | null): string | null {
  if (['slug', 'kind', 'unitType', 'layer'].includes(field)) return LOCKED_MESSAGES.creation
  if (displayStatus({ status, startedAt }) === 'scheduled') return LOCKED_MESSAGES.scheduled
  if (table[status].some(editable => editable === field)) return null
  if (status === 'running') {
    if (field === 'allocation') return LOCKED_MESSAGES.runningAllocation
    if (field === 'metrics') return LOCKED_MESSAGES.runningMetrics
    return LOCKED_MESSAGES.running
  }
  if (status === 'paused') return field === 'metrics' ? LOCKED_MESSAGES.runningMetrics : LOCKED_MESSAGES.paused
  if (status === 'decided') return LOCKED_MESSAGES.decided
  if (status === 'archived') return LOCKED_MESSAGES.archived
  return LOCKED_MESSAGES.other
}
