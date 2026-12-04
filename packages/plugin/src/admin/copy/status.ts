import { controlVersionName } from '../../labels/arms.js'

export const STATUS_TOOLTIPS = {
  draft: 'Draft',
  running: 'Running',
  stopped: (label?: string) => `Stopped — everyone sees ${controlVersionName(label)}`,
  decided: 'Decided — everyone sees the winner',
  decidedWithHoldout: 'Decided — everyone sees the winner, except the holdout',
  archived: 'Archived',
} as const
