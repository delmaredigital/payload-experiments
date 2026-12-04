import type { Status } from '../../types/contracts.js'
import type { EditableField } from '../../types/admin.js'

const runningFields = ['name', 'hypothesis'] as const

export const EDITABLE_BY_STATUS: Record<Status, readonly EditableField[]> = {
  draft: ['name', 'hypothesis', 'arms', 'targeting', 'allocation', 'flagPoint', 'metrics', 'analysis', 'exposurePolicy', 'pageCollection', 'schedule'],
  stopped: ['name', 'hypothesis', 'arms', 'targeting', 'allocation', 'metrics', 'analysis', 'exposurePolicy', 'pageCollection', 'schedule'],
  running: runningFields,
  paused: runningFields, // 0.5 T3/T8 refines
  decided: ['name', 'hypothesis'],
  archived: [],
}
export function isEditable(status: Status, field: EditableField): boolean {
  return EDITABLE_BY_STATUS[status].includes(field)
}
