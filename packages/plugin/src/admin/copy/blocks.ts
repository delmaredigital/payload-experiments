import { API_MESSAGES } from '../../testSurface/copy/common.js'
import { ARM_LABELS, controlVersionName } from '../../labels/arms.js'
export const BLOCK_COPY = {
  testBlock: 'Test a block on this page',
  pick: 'Choose a block',
  empty: 'There are no saved blocks to test yet.',
  blockChanged: 'This block changed while you were working. Nothing was replaced. Try again.',
  replace: 'Replace',
  replaceVersion: 'Replace a version in',
  cancel: 'Cancel',
  retry: 'Try again',
  saveFirst: 'Save your changes to test this block.',
  setup: 'Set up the test',
  copy: (label?: string) => `Copy ${controlVersionName(label)} into this version`,
  confirmCopy: (label?: string) => `Replace this version's content with a copy of ${controlVersionName(label)}? Edits you made to this version will be lost.`,
  unwrap: 'Unwrap',
  removeAndUnwrap: 'Remove the test and unwrap',
  deleteAndUnwrap: 'Delete and unwrap',
  alreadyDeleted: API_MESSAGES.testAlreadyDeleted,
  noLongerDraft: API_MESSAGES.testNoLongerDraft,
  finishUnwrap: 'The test was removed; use Unwrap to finish.',
  deleted: `This block's test was deleted; the page shows ${controlVersionName()}.`,
  discarded: (label?: string) => `Winner discarded: this block shows ${controlVersionName(label)}. Use Unwrap to replace it with the content of ${controlVersionName(label)}.`,
  neverDecided: (label?: string) => `Archived without a winner: this block shows ${controlVersionName(label)}. Use Unwrap to replace it with the content of ${controlVersionName(label)}.`,
  running: "Running: visitors see different versions. Edit a version's tab to change it; the change is noted on the results.",
  paused: (label?: string) => `Paused. Visitors see ${controlVersionName(label)}. Editing content now can affect the comparison when the test resumes.`,
  stopped: (label?: string) => `Stopped: visitors see ${controlVersionName(label)}.`,
  archivedReplaceWhy: 'To keep the winner on this page without the test, replace the Test block.',
  archivedReplaceSteps: ['Copy the winning content into ordinary page blocks.', 'Remove the Test block.'],
  slotLabels: { control: ARM_LABELS.control, variantA: ARM_LABELS.variantA, variantB: ARM_LABELS.variantB, variantC: ARM_LABELS.variantC } as Record<string, string>,
  wrapRefusals: {
    'wrap-target-missing': 'Reload to see the current page.',
    'locked-placement': 'Another editor has this page open. Try again when it is unlocked.',
    'invalid-status': 'This action is not available in the current status.',
    'unknown-collection': "That page type isn't set up for tests.",
    'invalid-body': 'Choose a block test.',
  } as Record<string, string>,
}
export const blockPosition = (label: string, position: number) => `${label} (block ${position})`
export const blockTestName = (title: string, label: string) => `${title}: ${label}`
export const blockDraftStatus = (name: string, label?: string) => `This block is being tested in the draft test ${name}. Visitors see ${controlVersionName(label)} until it starts.`
export const blockDecidedStatus = (winner: string, rollout: boolean, label?: string) => `Decided: visitors see ${winner}${rollout ? `; a holdout still sees ${controlVersionName(label)}` : ''}.`
export type BlockLinkedCopy = { before: string; link: string; after: string }
export const blockRunningUnwrap: BlockLinkedCopy = { before: 'Stop ', link: 'the test', after: ' to unwrap.' }
export const blockDecidedUnwrap: BlockLinkedCopy = { before: 'To put the winner into this page, use "Make it the content" on ', link: 'the test', after: '.' }
export function blockFinishedCopy(winner: string, originalWon = false, emptyWinner = false, label?: string): BlockLinkedCopy {
  const control = controlVersionName(label)
  const before = emptyWinner
    ? `Archived: the winner has no content here, so visitors see ${control}. Unwrap leaves the page as visitors see it now. View the results on `
    : originalWon
      ? `Archived: ${control} won. This block shows ${winner}. Use Unwrap to keep its content without the Test block. View the results on `
      : `Archived: this block keeps serving ${winner}, with ${control} as a fallback if it is empty. View the results on `
  return { before, link: 'the test', after: '.' }
}
export const blockFinishedStatus = (winner: string, originalWon = false, label?: string) => { const copy = blockFinishedCopy(winner, originalWon, false, label); return copy.before + copy.link + copy.after }
export const blockDeleteConfirmation = (name: string, label?: string) => `Delete the draft test ${name} and put ${controlVersionName(label)} back in its place? Deleting the test can't be undone.`
export const blockUnwrapConfirmation = (name: string, label?: string) => `${controlVersionName(label, true)} replaces this block when you save the page. The test ${name} and its results are kept.`
export const blockUnwrapNotice = (drafts: boolean, deleted: boolean) => `${deleted ? 'The draft test was deleted and the block unwrapped.' : 'The block was unwrapped.'} ${drafts ? 'Save draft' : 'Save'} to keep it.`
export const blockSaveNotice = (drafts: boolean) => drafts ? 'Save a draft of this page to add the test.' : 'Save this page to add the test.'
export const blockSyncNotice = (drafts: boolean) => drafts ? 'Versions were updated to match the test. Save draft to keep them.' : 'Versions were updated to match the test. Save to keep them.'
