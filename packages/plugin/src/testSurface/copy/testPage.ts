import type { ExperimentKind } from '../../types/contracts.js'
import { ACTIONS_COPY } from './actions.js'
import { API_MESSAGES } from './common.js'
import { PLACEMENT_LANGUAGES } from './languages.js'

const guardrailsShort = 'Must not get worse'
const secondaryShort = 'Also keep an eye on'

export const TEST_PAGE = {
  noAudienceRules: 'No audience choices are available here. Everyone eligible takes part; leave this section as it is.',
  editVersionsOnCanvas: 'Edit version content on the canvas.',
  clickPageGroup: "On this test's page",
  clickGoalHelp: 'A click shows interest, not the result you want.',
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
  sections: { what: "What you're testing", versions: 'Versions', win: 'What counts as a win', who: 'Who takes part (optional)', length: 'How long', advanced: 'Advanced settings · for developers' },
  hypothesis: 'Why are you testing this? (optional)', hypothesisPlaceholder: 'We believe … will … because …',
  notPlaced: 'Not on a page yet. Open a page, add an Experiment block and choose this test.',
  onPage: 'On:', openPage: 'Open the page', editedOnPage: 'Versions are edited on the page.', editOnPage: 'Edit on page',
  empty: 'Empty', pageReady: 'Page ready', addPageAddress: 'Add a page address',
  ready: 'Content ready', emptySlot: 'Nothing in this slot yet', pageBinding: 'Each version is a whole page at its own address.',
  pageAddress: 'Page address', holdoutContent: 'Sees the Original', label: 'Version label', weight: 'Share (%)',
  balanceHelp: 'Changing a share balances the other versions so the total stays at 100%.',
  addVersion: 'Add a version', addHoldout: 'Add a holdout', split: 'Split evenly', remove: 'Remove version',
  invalidShare: 'Use a whole number from 0 to 100.',
  holdoutPrefix: 'Holdout: ',
  allocation: 'How many people take part', traffic: 'How people are split',
  otherGoals: 'Other goals (optional)', otherGoalsTitle: 'Other goals',
  dontTrack: "Don't track", watch: 'Watch', mustNotWorsen: 'Must not get worse',
  otherGoalsHelp: "Watch: shown in results. Must not get worse: you're warned if a version makes it worse.",
  goal: 'Goal', goalHelp: 'The one thing you want more of. It decides the winner.',
  guardrailsShort,
  secondaryShort, manageGoals: 'Manage goals', chooseGoal: 'Choose a goal',
  goalsError: "Couldn't load goals. Try again.", noGoal: 'None selected', missingGoal: 'A goal that no longer exists', goalUnavailable: 'Goal details unavailable',
  everyone: 'Everyone on the pages where this appears.', rulesSummary: 'Only people matching these rules.', addRule: 'Add a rule', removeRule: 'Remove rule',
  blockPathRule: 'This rule no longer applies to page block tests; remove it.',
  targetingValue: (attribute: string) => `Value for ${attribute}`,
  attribute: 'Attribute', comparison: 'Comparison', value: 'Value', yes: 'Yes', no: 'No',
  reach: 'About how many people will see this per day?', reachHelp: 'A rough number is fine. It only sets the suggested length.',
  duration: 'Planned length (days)', noSuggestion: 'Enter a daily number above to get a suggestion. 4 weeks is a safe default.',
  chooseGoalSuggestion: 'Choose a goal to get a suggestion.', required: '(required)',
  apply: 'Apply', infeasible: 'This may need more people than are available.',
} as const

export const suggestedWeeks = (weeks: number) => `Suggested: about ${Math.round(weeks * 10) / 10} weeks`
export const weeksHint = (days: number) => `About ${Math.round(days / 7 * 10) / 10} weeks`
export const NUMBER_COMPARISONS = { eq: 'is', neq: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' } as const

export const placementCount = (count: number) => ` (placed ${count} times)`

export const DELETE_TEST = {
  action: 'Delete test', cancel: 'Cancel', deleted: 'Test deleted.',
  title: (name: string) => `Delete “${name}”?`,
  consequences: 'This permanently deletes the test and all its rounds and results.',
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
  content: 'Deleting the test does not delete your page content. An Experiment block that used this test stays on its page and says the test was deleted.',
  archiveFirst: 'You can delete this test after it is archived.',
  close: 'Close',
} as const

export function deleteStatusCopy(status: string, kind?: ExperimentKind): string {
  switch (status) {
    case 'running': return 'Stop the test, then archive it before deleting it.'
    case 'stopped': return DELETE_TEST.archiveFirst
    case 'decided':
      if (!kind) return `${DELETE_TEST.archiveFirst} Open the test to see the available archive options.`
      if (kind === 'code') return `${DELETE_TEST.archiveFirst} To archive it, choose the action that confirms the developer has put the winner in the code, or choose ${ACTIONS_COPY.discard}. Type the confirmation for either choice.`
      return `${DELETE_TEST.archiveFirst} Choose ${ACTIONS_COPY.makeContent} to keep the winner, or choose ${ACTIONS_COPY.discard} and type the confirmation. If every entry in the content report is updated or dismissed, choose ${ACTIONS_COPY.finish}.`
    default: return API_MESSAGES.deleteInvalidStatus
  }
}
