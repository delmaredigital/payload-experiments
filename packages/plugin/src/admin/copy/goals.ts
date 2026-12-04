import { CLICK_GOAL_COPY } from '../../goals/picker/copy.js'
import { percentileTail } from '../../testSurface/copy/metrics.js'
export const GOALS_COPY = {
  slugRule: CLICK_GOAL_COPY.slugRule, duplicateSlug: CLICK_GOAL_COPY.duplicateSlug,
  duplicateSlugMain: 'Another goal already uses this short name. Choose another.',
  title: 'Goals', goal: 'Goal', newGoal: 'New goal', name: 'Name', source: 'Measured by', directionColumn: 'Better when',
  nameRequired: 'Enter a name for this goal.',
  direction: 'Better when it goes', increase: 'More is better', decrease: 'Less is better', usedBy: 'Used by', status: 'Status',
  showLess: 'Show less',
  inUse: 'In use', unused: 'Not used yet', empty: 'No goals yet. A goal is what a test tries to improve.',
  loading: 'Loading goals…', loadError: "Couldn't load goals. Try again.", retry: 'Try again',
  slug: 'Short name', slugHelp: 'A unique short name for this goal.', slugLocked: 'The short name stays the same once a test uses this goal.',
  sourceLocked: 'What this goal measures stays the same once a test uses it.',
  chooseSource: 'Choose an outcome', window: 'Count results for (days)', windowError: 'Enter a whole number of days, at least 1.',
  minimum: 'Minimum completions before deciding', minimumError: 'Enter a number of at least 1.',
  advanced: 'Advanced', capping: 'Limit very large values', capType: 'Limit by', capValue: 'Fixed amount',
  noCap: "Don't limit", absolute: 'Limit to a fixed amount', fixedAmountError: 'Enter an amount of zero or more.',
  threshold: 'Warn when it gets worse by (%)', createGoal: 'Create goal', saving: 'Saving…', cancel: 'Cancel', remove: 'Delete goal',
  thresholdError: 'Enter a percentage of zero or more, or leave blank for 5%.',
  deleting: 'Deleting…', saveError: CLICK_GOAL_COPY.saveError, deleteError: "Couldn't delete the goal. Try again.",
  breadcrumb: 'Breadcrumb', missing: 'This goal no longer exists.', notFound: 'This goal no longer exists.',
  backToTest: 'Back to the test', useGoal: 'Use this goal', search: 'Search goals', clearSearch: 'Clear search',
  roles: { primary: 'Main goal', secondary: 'Also tracked', guardrails: 'Must not get worse' },
  fields: 'Goal details', deleteTitle: 'Delete this goal?', deleteBody: 'This cannot be undone.', confirmDelete: 'Delete',
  thoseTests: 'those tests', deleteLockedEnd: ' first.',
} as const

export function goalUsedBy(count: number) { return `Used by ${count} ${count === 1 ? 'test' : 'tests'}` }

export function goalInUse(count: number) { return `In use by ${count} ${count === 1 ? 'test' : 'tests'}` }
export function goalDeleteLockedStart(count: number) { return `${goalUsedBy(count)}. Remove it from ` }
export function goalsNoMatches(search: string) { return `No goals match “${search}”.` }

export function goalShowAll(count: number) { return `Show all ${count}` }
export function largestValues(quantile: string) {
  return `Limit the largest ${percentileTail(Number(quantile))}%`
}
