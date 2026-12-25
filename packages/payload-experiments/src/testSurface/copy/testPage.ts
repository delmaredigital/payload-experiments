import type { ExperimentKind } from '../../types/contracts.js'
import { GOAL_ROLES } from './metrics.js'
import { API_MESSAGES, LOCKED_MESSAGES } from './common.js'
import { PLACEMENT_LANGUAGES } from './languages.js'
import { SCHEDULE_COPY, scheduleWindowsCopy } from './schedule.js'
import type { ScheduleWindow } from '../../schedule/types.js'

export const TEST_PAGE = {
  noAudienceRules: 'No audience choices are available here. Everyone eligible takes part; leave this section as it is.',
  editVersionsOnCanvas: 'Edit version content on the canvas.',
  clickPageGroup: "On this test's page",
  staleEdit: 'This test changed. Reload to see the latest settings and discard your unfinished edits.', reload: 'Reload',
  reloadAfterError: 'Reload to discard your unfinished edits and try again.',
  draftNotSaved: 'Your edit is still unsaved.',
  conflictChoice: 'Your edit is unsaved. Choose which value to keep. Saving your edit replaces the saved value shown below.',
  keepEdit: 'Save my edit', retryEdit: 'Try saving again',
  editInvalid: 'Enter a valid value before saving.',
  detachedEdit: (field: string) => `Your edit to “${field}” is still unsaved. Return to the field to finish it, or copy your edit and discard it here.`,
  discardEdit: 'Discard edit',
  savedValueChanged: 'This field changed while you were editing.', savedValue: 'Saved value', emptyValue: '(empty)', useSavedValue: 'Use saved value',
  loading: 'Loading test…', forbidden: "You don't have access to this test.", missing: 'This test no longer exists.',
  error: "Couldn't load this test.", retry: 'Try again', name: 'Test name', results: 'Results',
  tests: 'Tests', test: 'Test', navigation: 'Sections', completePrefix: 'Complete: ', incompletePrefix: 'Incomplete: ',
  complete: 'Complete', incomplete: 'Incomplete', completeMark: '✓', incompleteMark: '○',
  kinds: { block: 'Page block', page: 'Whole page', flag: 'Setting', code: 'Setting' },
  sections: { what: "What you're testing", versions: 'Versions', win: 'What counts as a win', who: 'Who takes part (optional)', length: 'How long', schedule: SCHEDULE_COPY.heading, advanced: 'Advanced settings · for developers' },
  hypothesis: 'Why are you testing this? (optional)', hypothesisPlaceholder: 'We believe … will … because …',
  notPlaced: 'This test needs a block on a page. Add it to a Test block.',
  onPage: 'Page:', openPage: 'Open page', published: 'Published', draft: 'Draft', editedOnPage: 'Versions are edited on the page.', editOnPage: 'Edit on page',
  empty: 'Empty', pageReady: 'Page ready', addPageAddress: 'Add a page address',
  ready: 'Content ready', emptySlot: 'Nothing in this slot yet', pageBinding: 'Each version is a whole page at its own address.',
  partialSlotContent: 'Some slots empty',
  pageAddress: 'Page address', valueColumn: 'Value', label: 'Version label', weight: 'Share (%)',
  balanceHelp: 'Changing a share balances the other versions so the total stays at 100%.',
  addVersion: 'Add a version', addHoldout: 'Add a holdout', split: 'Split evenly', remove: 'Remove version',
  invalidShare: 'Use a whole number from 0 to 100.',
  holdoutPrefix: 'Holdout: ',
  allocation: 'How many people take part', traffic: 'How people are split',
  otherGoals: 'Other goals (optional)', otherGoalsTitle: 'Other goals',
  dontTrack: "Don't track", watch: GOAL_ROLES.secondary, mustNotWorsen: GOAL_ROLES.guardrail,
  otherGoalsHelp: "Also tracked goals appear in results. Choose Must not get worse to get a warning when a version hurts that goal.",
  goal: GOAL_ROLES.primary, goalHelp: 'The one thing you want more of. It decides the winner.', guardrailsShort: GOAL_ROLES.guardrail, secondaryShort: GOAL_ROLES.secondary, manageGoals: 'Manage goals', chooseGoal: 'Choose a goal',
  goalsError: "Couldn't load goals. Try again.", noGoal: 'None selected', missingGoal: 'A goal that no longer exists', goalUnavailable: 'Goal details unavailable',
  everyone: 'Everyone on the pages where this appears.', rulesSummary: 'Only people matching these rules.', addRule: 'Add a rule', removeRule: 'Remove rule',
  blockPathRule: 'This rule no longer applies to page block tests; remove it.',
  targetingValue: (attribute: string) => `Value for ${attribute}`,
  attribute: 'Attribute', comparison: 'Comparison', value: 'Value', yes: 'Yes', no: 'No',
  reach: 'About how many people will see this per day?',
  duration: 'Planned length (days)', activeDuration: 'Planned length (active days)', endDate: 'Planned end date', noSuggestion: 'Enter a daily number to get a suggested length. 4 weeks is a safe default.',
  chooseGoalSuggestion: 'Choose a goal to get a suggestion.',
  insufficientGoalData: "There isn't enough past data for this goal to suggest a length yet. 4 weeks is a safe default.",
  required: '(required)',
  apply: 'Apply', infeasible: 'This may need more people than are available.',
} as const

const weeksLabel = (weeks: number, weekends: boolean) => {
  const count = weekends ? Math.ceil(weeks) : Math.round(weeks * 10) / 10
  return `${count} ${weekends ? 'weekend' : 'week'}${count === 1 ? '' : 's'}`
}
export const suggestedWeeks = (weeks: number, weekends = false) => `Suggested: about ${weeksLabel(weeks, weekends)}`
export const scheduledEstimateCopy = (weeks: number, weekends: boolean, windows: ScheduleWindow[], zone: string, at: Date) =>
  `Runs ${scheduleWindowsCopy(windows, zone, at)}. About ${weeksLabel(weeks, weekends)} to reach a reliable answer.`
/** The one page-level lock note: replaces the section notes that would all say the same thing.
 * It names only what it locks: the name and reason stay editable, goals keep their own note, and "Let more people in" sits at the bottom. */
const PAGE_LOCK: Partial<Record<string, string>> = {
  [LOCKED_MESSAGES.running]: 'Versions, audience and length are locked while the test is running. Stop the test to change them.',
  [LOCKED_MESSAGES.paused]: 'Versions, audience and length are locked while the test is paused. Stop the test to change them.',
  [LOCKED_MESSAGES.scheduled]: 'Cancel the schedule to change these settings.',
  [LOCKED_MESSAGES.decided]: 'Only the name and the reason for testing can change after the decision.',
}
export const pageLockNote = (sectionNote: string) => PAGE_LOCK[sectionNote] ?? sectionNote
export const weeksHint = (days: number, daysPerWeek = 7, weekends = false) => `About ${weeksLabel(days / daysPerWeek, weekends)}`
export const NUMBER_COMPARISONS = { eq: 'is', neq: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' } as const

export const placementCount = (count: number) => ` (placed ${count} times)`

export const DELETE_TEST = {
  action: 'Delete test', cancel: 'Cancel', deleted: 'Test deleted.',
  title: (name: string) => `Delete “${name}”?`,
  consequences: "This permanently deletes the test and all its rounds and results. You can't undo this.",
  alreadyDeleted: 'This test was already deleted.',
  checking: 'Checking what visitors will see…',
  checkFailed: "Couldn't check what visitors will see after deletion. You can still choose to delete this test.",
  noEffect: 'Deleting this test will not change what visitors see.',
  versionChange: (before: string, after: string) => `${before} → ${after}`,
  morePages: (count: number) => `${count} more ${count === 1 ? 'page' : 'pages'}.`,
  ...PLACEMENT_LANGUAGES,
  blockWinner: (label: string) => `On these pages, visitors will see ${label} again, or nothing where it is empty:`,
  currentSite: 'This list reflects the site right now.',
  changedPages: (count: number) => `${count} ${count === 1 ? 'page' : 'pages'} will change`,
  unreadablePages: (count: number, total: number) => total === 1 ? "You can't open this page." : count === total ? "You can't open any of these pages." : `You can't open ${count} of these pages.`,
  pageWinner: 'These addresses will change where they send visitors:',
  content: 'Deleting the test does not delete your page content. A Test block that used this test stays on its page and says the test was deleted.',
  runningSteps: ['Stop the test.', 'Archive the test.'],
  archiveFirst: 'You can delete this test after it is archived.',
  close: 'Close',
} as const

export function deleteStatusCopy(status: string, kind?: ExperimentKind): string {
  switch (status) {
    case 'paused': // 0.5 T3/T8 refines
    case 'running': return DELETE_TEST.archiveFirst
    case 'stopped': return DELETE_TEST.archiveFirst
    case 'decided':
      if (!kind) return `${DELETE_TEST.archiveFirst} Open the test to see the available archive options.`
      return `${DELETE_TEST.archiveFirst} Use the archive controls on the test.`
    default: return API_MESSAGES.deleteInvalidStatus
  }
}

export const SCHEDULE_VALIDATION = {
  endAt: 'Choose an end date and time after the start.',
  timeZone: 'Enter an IANA time zone, such as America/New_York.',
  days: 'Choose at least one day of the week.',
  clockTime: 'Enter a time in HH:MM format using a 24-hour clock.',
} as const
