import { occupancyMessage, unpublishedPlacementsCopy } from './readiness.js'

export const API_MESSAGES = {
  testAlreadyDeleted: 'This test was already deleted. Reload the page.',
  deleteInvalidStatus: 'Only draft and archived tests can be deleted. Open the test to see how to archive it.',
  testNoLongerDraft: 'This test is no longer a draft. Reload the page.',
  notFound: 'This test no longer exists.',
  goalNotFound: 'That goal no longer exists. Choose another goal.',
  roundChanged: 'This round has changed. Reload the page.',
  roundNotFound: 'That round no longer exists. Choose another round.',
  commitUnverified: 'The change may not have been saved. Reload to check.',
  transactionIsolation: "The site's database settings don't allow this right now. Ask your developer to check the server log.",
  notImplemented: "This isn't available yet.",
  unauthenticated: 'Your session has expired. Sign in again.',
  forbidden: "You don't have permission to do this.",
  network: "Couldn't reach the server. Check your connection.",
  failed: "Couldn't complete this change. Try again.",
  unreadable: "Couldn't read the server's response. Reload to check.",
  deleteImpactUnavailable: "Couldn't check what visitors will see after deletion. Reopen this dialog to check again.",
} as const

export const LOCKED_MESSAGES = {
  creation: 'Set when the test was created.',
  running: 'Locked while the test is running. Stop the test to change this.',
  paused: 'Locked while the test is paused. Stop the test to change this.',
  scheduled: 'Cancel the schedule to change this.',
  runningAllocation: 'To include more people, use "Let more people in" at the bottom of the page. To include fewer, stop the test; the change applies when you start it again.',
  runningMetrics: 'Use "Add a goal" to track another goal. The main goal is fixed for this round.',
  decided: 'Locked after the decision.',
  archived: "Archived tests can't be changed.",
  other: "Can't be changed in this state.",
} as const

export function refusalMessage(code: string | undefined, status: number, message?: string, options?: { notFound?: string; forbidden?: string; codes?: Readonly<Record<string, string>>; fallback?: string }, detail?: unknown): string {
  // Authorization takes priority over code copy; entry-specific 404s still name the missing entry.
  const mapped = code && options?.codes && Object.hasOwn(options.codes, code) ? options.codes[code] : undefined
  if (code === 'unauthenticated' || status === 401) return API_MESSAGES.unauthenticated
  if (code === 'forbidden' || status === 403) return options?.forbidden ?? API_MESSAGES.forbidden
  if (code === 'not-found' || status === 404) return mapped ?? options?.notFound ?? API_MESSAGES.notFound
  if (code === 'commit-unverified') return API_MESSAGES.commitUnverified
  if (code === 'not-implemented' || status === 501) return API_MESSAGES.notImplemented
  if (mapped !== undefined) return mapped
  if (code === 'occupied-in-range') return occupancyMessage(detail) ?? message ?? API_MESSAGES.failed
  if (code === 'placement-unpublished') return unpublishedPlacementsCopy(detail)
  return options?.fallback ?? (message || API_MESSAGES.failed)
}

export const INPUT_COPY = { selectRequired: 'Choose an option.' } as const
