import type { AddMetricWarning } from '../../types/endpoints.js'
import { asymmetricGoalsCopy, placementUncheckedCopy } from './readiness.js'
import type { ContentReportReason } from '../../types/reasons.js'

export const ACTIONS_COPY = {
  decisionUnavailable: 'This round can no longer be decided here. Copy your note before closing.',
  start: 'Start', restart: 'Start a new round', stop: 'Stop', decide: 'Decide',
  schedule: 'Schedule', pause: 'Pause', resume: 'Resume', reschedule: 'Change end date', cancelSchedule: 'Cancel schedule',
  pauseReason: 'Reason for pausing (optional)',
  pauseCount: (count: number, limit: number) => `${count} of ${limit} characters`,
  pauseBody: 'Everyone will see the Original until you resume. Results keep counting from where they stopped.',
  resumeBody: 'Visitors in this test will see their version again.',
  resumeEndedBody: 'The scheduled end has passed. Confirming will stop this round and keep its results.',
  rescheduleBody: 'Set a new end date and time, or leave it blank to run without an end date.',
  cancelScheduleBody: 'The scheduled round will be removed. Any earlier results will be kept.',
  release: 'Release holdout', makeContent: 'Make it the content', finish: 'Finish archiving',
  archive: 'Archive', discard: 'Discard winner',
  startBody: 'The test will start showing versions to visitors and collecting results.',
  restartBody: 'Visitors will start seeing test versions again. New results go into a new round, and earlier results are kept.',
  finishBody: 'The updated content stays in place. The test moves to Archived and keeps its results. You can then delete it.',
  hardCodedBody: 'The test moves to Archived and keeps its results. The site will use the version your developer made permanent. You can then delete the test.',
  confirmPermanentWinner: 'Confirm permanent winner',
  titleLead: {
    restart: 'Start a new round for', decide: 'Decide the winner for', 'release-holdout': 'Release the holdout for',
    'make-content': 'Make the winner permanent for', discard: 'Discard the winner for', 'hard-coded': 'Confirm the permanent winner for',
    allocate: 'Let more people into', 'add-metric': 'Add a goal to', 'release-pages': 'Release pages for',
  },
  decideBody: 'Choose the version visitors should see going forward. The test round ends and its results are kept.',
  decideRoundMissing: "Couldn't find the versions from this round. Close this dialog and check the current round.",
  actionChanged: 'This test changed. Close this dialog to see the current actions.',
  noResults: 'There are no results yet.', noRecommendation: "The results don't recommend a version yet.",
  different: 'You chose a different version than the results recommend.',
  noClearWinner: 'No clear winner yet, so this is a judgment call.',
  noClearWinnerAhead: (version: string) => `No clear winner yet. ${version} is ahead, but this could be chance.`,
  winningVersion: 'Winning version', chooseVersion: 'Choose a version',
  note: 'Decision note (optional)', requiredNote: 'Decision note (required for this choice)', confirmation: 'Confirmation',
  noEvidence: "No one has taken part yet, so there's nothing to compare. Deciding now picks a version without evidence.",
  decideAnyway: 'Decide anyway',
  typePhrase: 'Type the following to confirm:', cancel: 'Cancel', retry: 'Retry', done: 'Done',
  dismiss: 'Dismiss', dismissed: 'Dismissed', undo: 'Undo',
  contentArchived: 'The winner is now the content and the test is archived.',
  dismissLabel: (page: string) => `Dismiss ${page}`, undoLabel: (page: string) => `Undo dismiss ${page}`,
  dismissHelp: "Dismiss each page you plan to update by hand so you can finish archiving.",
  contentEntryNotDecided: "This test isn't decided, so its pages can't be changed.",
  contentEntryMissing: 'This page is no longer in the list. Reload to see the current list.',
  contentEntryDismissed: 'This page was already dismissed.',
  contentEntryNotDismissed: "This page isn't dismissed. Reload to see its current state.",
  contentEntryUpdated: 'This page is already updated.',
  contentEntryNotFound: 'This test no longer exists.',
  contentEntryFallback: "This page can't be changed right now. Reload to see its current state.",
  loading: 'Loading results…', updated: 'Updated', failed: 'Failed',
  contentReasons: {
    localized: "This page has more than one language; Make it the content can't publish it safely yet. Copy the winning version by hand.",
    locked: 'Someone is editing this page. Retry when they finish.',
    forbidden: "You can't read or update this page. Ask someone with access to update it by hand. If it was deleted or moved to trash, discard the winner to archive this test.",
    'not-found': 'This page could not be found. Check whether it was deleted.',
    validation: "This page couldn't be saved automatically. Update it by hand.",
    'update-failed': "This page couldn't be updated this time. Retry; if it keeps happening, ask a developer.",
  } satisfies Record<ContentReportReason, string>,
  missingContent: 'This page no longer exists; nothing to change.',
  partial: "Some pages still need changes.",
} as const

export const actionTitle = (action: string, test: string) => `${action} “${test}”?`
export const scheduleStartCopy = (date: string, recurring = false) => recurring
  ? `The schedule starts on ${date}. Visitors will see test versions during your recurring hours.`
  : `Visitors will start seeing test versions on ${date}.`
export const actionTitleFor = (action: string, test: string) => `${action} for “${test}”?`
export const actionsForTest = (test: string) => `Actions for ${test}`

export const stopCopy = (control: string) => `Visitors will go back to ${control}. The test stops collecting data and keeps its results. Starting again begins a new round.`
export const discardCopy = (control: string) => `Visitors go back to ${control}. The test moves to Archived and keeps its results and decision note. You can then delete it.`
export const archiveCopy = (control: string) => `The test moves out of the active list into Archived. It won't collect any more data, and visitors will keep seeing ${control}. You can still view the results or delete the test later. You can't restart it.`
export const decideCopy = (winner: string, holdout: boolean, control: string, isControl: boolean) => holdout && !isControl
  ? `Everyone except the holdout will see ${winner}. The holdout keeps seeing ${control} so we can measure the shipped change.`
  : `Everyone will see ${winner}.`
export const releaseCopy = (winner: string) => `The holdout will see ${winner} too. Measuring since shipping ends.`
export const makeContentCopy = (winner: string, kind: 'block' | 'page' | 'flag') => kind === 'flag'
  ? `Saves ${winner}'s settings as the new defaults so the test can be archived.`
  : kind === 'page' ? `Archives the test and keeps serving ${winner} at the test's addresses. The pages and results are kept.`
    : `Copies ${winner} into the page content so the test can be archived.`
export const hardCodedLabel = (winner: string) => `The developer has hard-coded ${winner}`

/** Old reports can contain host error text: never interpolate an unknown string. */
export const contentReportCopy = (reason: string | undefined, ok = false) => reason === 'not-found' && ok ? ACTIONS_COPY.missingContent
  : ACTIONS_COPY.contentReasons[reason !== undefined && Object.hasOwn(ACTIONS_COPY.contentReasons, reason) ? reason as ContentReportReason : 'update-failed']

// Each dismiss/restore refusal code has its own sentence; server text is never shown.
export const CONTENT_ENTRY_REFUSALS = {
  notFound: ACTIONS_COPY.contentEntryNotFound,
  codes: {
    'not-decided': ACTIONS_COPY.contentEntryNotDecided,
    'entry-not-found': ACTIONS_COPY.contentEntryMissing,
    'entry-ok': ACTIONS_COPY.contentEntryUpdated,
    'entry-dismissed': ACTIONS_COPY.contentEntryDismissed,
    'entry-not-dismissed': ACTIONS_COPY.contentEntryNotDismissed,
  },
  fallback: ACTIONS_COPY.contentEntryFallback,
} as const

export function addMetricWarningCopy(warning: AddMetricWarning): string {
  if (warning.code === 'goal-added-mid-test') return "Clicks before this goal was added aren't counted (the same for every version)."
  if (warning.code === 'placement-unchecked') {
    const path = (warning.detail as { path?: unknown } | null | undefined)?.path
    return placementUncheckedCopy(typeof path === 'string' ? path : 'This page')
  }
  return asymmetricGoalsCopy(warning.detail)
}
