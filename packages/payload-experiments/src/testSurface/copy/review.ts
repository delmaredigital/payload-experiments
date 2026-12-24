import { GOAL_ROLES } from './metrics.js'

export const REVIEW_COPY = {
  noBaseline: 'No data yet for this goal.',
  preview: 'Preview',
  previewBlocked: 'Your browser blocked the preview window. Allow pop-ups for this site.',
  placedTimes: (n: number) => `(placed ${n} times on this page)`,
  raise: 'Raise allocation',
  addMetric: 'Add a goal',
  allocationBody: 'Raising allocation adds people; nobody already taking part changes group. Lowering needs a new round.',
  allocationInvalid: 'Enter a whole percentage higher than the current allocation and no more than 100.',
  role: 'How it counts',
  primary: GOAL_ROLES.primary, supporting: GOAL_ROLES.secondary,
  guardrail: GOAL_ROLES.guardrail,
  metric: 'Goal',
  chooseMetric: 'Choose a goal',
  loadingMetrics: 'Loading goals…',
  createGoal: 'Create a goal',
  noMetrics: 'There are no goals yet.',
  allMetricsAttached: 'Every goal is already on this test.',
} as const
