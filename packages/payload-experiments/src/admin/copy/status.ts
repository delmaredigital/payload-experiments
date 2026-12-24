import { controlVersionName } from '../../labels/arms.js'

export const STATUS_TOOLTIPS = {
  draft: 'Draft',
  running: 'Running',
  scheduled: 'Scheduled',
  paused: 'Paused — everyone sees the Original',
  stopped: (label?: string) => `Stopped — everyone sees ${controlVersionName(label)}`,
  decided: 'Decided — everyone sees the winner',
  decidedWithHoldout: 'Decided — everyone sees the winner, except the holdout',
  archived: 'Archived',
} as const

export const pausedPageStatus = (version: string, test: string) => `This page is ${version} in the paused test ${test}. Editing content now can affect the comparison when the test resumes.`
