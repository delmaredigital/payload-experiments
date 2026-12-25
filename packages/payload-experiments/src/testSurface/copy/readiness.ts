import { isValidTimeZone } from '../../schedule/activeTime.js'
import { controlVersionName } from '../../labels/arms.js'
import type { OccupiedInRangeDetail } from '../../types/endpoints.js'

export const PLACEMENT_FAILURE_COPY = {
  'placements-failed': "Couldn't check where this test is used. Try again.",
  forbidden: "You don't have permission to check where this test is used.",
  'not-found': "A page used by this test no longer exists. Choose another page.",
} as const

export const SAVE_PAGE = 'Save this page to put the test on it.'
export const PUBLISH_PAGE = 'Publish this page to start the test.'
export const RUNNING_PUBLISH_PAGE = "This test is running, but visitors won't see it here until this page is published."
export const RUNNING_SAVE_PAGE = "This test is running, but visitors won't see it here until this page is saved and published."

export const READINESS_COPY = {
  beforeStart: 'Before you can start:',
  label: 'Readiness', refresh: 'Check again', addGoal: 'Add a goal',
  needsAttention: 'Needs attention', needsAttentionPrefix: 'Needs attention: ',
  missingVersions: 'This test is missing its saved versions. Open the test and check its setup before changing this page.',
  addMissingVersionContent: 'Add content to the empty versions.',
  summaryMissingVersionContent: 'Add or publish the missing version content.',
  saveGeneralError: "Couldn't save. Reload to check the saved test.",
  changing: 'Saving this change…', reloadAfterError: "Couldn't save the test. Reload to check its saved settings before starting.",
  chooseGoalToAdd: 'Choose a goal to add it to this test.',
  reloadFirst: 'Reload to see the latest settings and discard your unfinished edits.',
  ready: 'Ready to start.', saveFirst: 'Wait for your changes to save.',
  finishEdits: 'Finish your edits before starting the test.',
  saving: 'Saving…', saved: 'Saved', saveError: "Couldn't save — see the highlighted field",
  invalidRequest: "This test's setup couldn't be checked.",
  checkError: "Couldn't check readiness. Try again.", checking: 'Checking readiness…', retry: 'Try again',
  archived: 'Archived.', running: 'Running', stopped: 'Stopped', decided: 'Decided',
  addMetric: 'Add a goal to track alongside the main goal.', allocate: 'Let more people in',
  participation: 'How many people take part (%)',
  noPlacements: 'This test needs a block on a page. Add it to a Test block.',
  placementRemoved: "The block for this test was removed from its page, so it can't start again. Its results are kept. To test the block again, start a new test from the page.",
  noPoint: 'Choose the setting to test.',
  busy: 'Another test is already running on this setting. Stop it first.',
  noGoal: 'Choose a goal.', unknownGoal: "This goal's data source isn't available. Choose another goal.",
  noDuration: 'Choose how long to run it.', noReach: 'Enter how many people reach this per day.',
  full: "This test's group is full. Lower how many people take part, or create the test again without the group.",
  differentPeople: "This test's group counts different people. Create the test again without the group.",
  uncheckedPages: "Version pages aren't checked; make sure each one is published.",
  chooseDifferentPage: 'Choose a different page', choosePages: 'Choose pages',
  publishPage: 'Publish the page', saveAndPublishPage: 'Save and publish the page',
  noTargets: 'Choose a page for each version.',
  pageVisitors: 'Whole-page tests count visitors. Create the test again counting visitors.',
  blockPathRule: 'Remove the page-path rule in Who takes part; page block tests run on their page.',
  // Next steps repeat the button label verbatim (testPage.ts removeRule).
  removeRule: 'Remove rule',
  ruleFallback: 'check the value', versionFallback: 'check the group settings',
  groupFallback: 'each version', parameterFallback: 'each setting', attributeFallback: 'this attribute',
} as const

export const unsupportedContentCopy = (page: string) => `${page} has more than one language, so Make it the content isn't available for it; you'll copy the winning version by hand.`
export const pageInUseCopy = (path: string, version = false, label?: string) => version
  ? `${path} is already in another running or decided test. Make a new copy of ${controlVersionName(label)} for this version, or finish that test first.`
  : `Another running or decided test already uses ${path}. Choose a different page, or finish that test first.`
export function occupiedInRangeCopy(detail: Pick<OccupiedInRangeDetail, 'otherTestName' | 'from' | 'place' | 'timeZone'>, place = detail.place ?? 'page') {
  const zone = detail.timeZone && isValidTimeZone(detail.timeZone) ? detail.timeZone : 'UTC'
  const from = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' }).format(new Date(detail.from))
  return `${detail.otherTestName} uses this ${place} from ${from}.`
}
export function occupancyMessage(value?: unknown) {
  if (!value || typeof value !== 'object') return undefined
  const { otherTestName, from, place, timeZone } = value as Partial<OccupiedInRangeDetail>
  if (typeof otherTestName !== 'string' || !otherTestName.trim() || typeof from !== 'string' || !Number.isFinite(Date.parse(from))) return undefined
  return occupiedInRangeCopy({ otherTestName, from, timeZone, place: place === 'setting' || place === 'traffic group' ? place : 'page' })
}
export const scheduleOccupancyCopy = {
  invalidStart: 'Choose a valid start time.',
  pastEnd: 'Choose an end time after the test starts.',
  timeZone: 'Choose a valid time zone for this schedule.',
  windows: 'Choose at least one day for each time window.',
  notLive: 'This test has not gone live. You can cancel a scheduled start before it goes live.',
  notPausable: 'A rollout cannot be paused.',
  paused: 'Resume this test before changing how many people take part.',
  reschedulePast: 'Choose an end time in the future and after the test starts.',
  scheduleStarted: 'You can only cancel a schedule before the test goes live and before anyone has taken part.',
} as const
export const unpublishedPageCopy = (path: string, context?: { original: boolean; found: boolean; collection: string }, label?: string) => !context
  ? `${path} isn't a published page yet. Publish it, or choose another page.`
  : context.original ? `${path} isn't published, so it can't be ${controlVersionName(label)}. Publish it, or choose another page.`
    : context.found ? `${path} is still a draft. Publish it in ${context.collection} to get it ready for the test.`
      : `${path} isn't published yet, or no page has that address. Publish it in ${context.collection}, or choose another page.`
/** Old responses may include raw host errors; unknown strings use authored copy. */
export const placementFailureCopy = (reason: unknown) => PLACEMENT_FAILURE_COPY[typeof reason === 'string' && Object.hasOwn(PLACEMENT_FAILURE_COPY, reason) ? reason as keyof typeof PLACEMENT_FAILURE_COPY : 'placements-failed']

const withoutPeriod = (value: string) => value.trim().replace(/[.!?]+$/, '')
export const fixFieldsNext = (name: string) => `Fix the highlighted fields in ${name}.`
export const nextCopy = (sentence: string) => `Next: ${sentence}`
export const versionsNext = (detail: string) => `Fix the versions: ${withoutPeriod(detail)}.`
export const contentNext = (group: string, page = 'the page') => `Add content for ${group} on ${page}.`
export const draftContentNext = (group: string, page: string) => `${group} has content in the draft of ${page}. ${READINESS_COPY.publishPage}.`
export const unsavedContentNext = (group: string) => `${group} has unsaved content. ${READINESS_COPY.saveAndPublishPage}.`
export const partialContentNext = (group: string, page: string) => `Fill ${group} in the empty Test blocks on ${page}.`
export function summaryContentNext(groups: string[], draftGroups: string[] = []) {
  const format = new Intl.ListFormat('en-US')
  return [
    groups.length ? `Add or publish content for ${format.format(groups)}.` : '',
    draftGroups.length ? `Publish the draft content for ${format.format(draftGroups)}.` : '',
  ].filter(Boolean).join(' ')
}
export const parameterNext = (parameter: string, group: string) => `Set a value for ${parameter} on ${group}.`
export const placementNext = (group: string, detail: string) => `Add content for ${group} wherever this setting is used${detail.trim() ? `: ${withoutPeriod(detail)}` : ''}.`
export const goalPeopleNext = (people: string) => `This goal can't be measured for ${people}. Choose another goal.`
export const ruleNext = (detail: string) => `Fix the rule: ${withoutPeriod(detail)}.`
export const attributeNext = (attribute: string) => `Remove the rule on ${attribute}: it isn't available.`
export const firstStartOnlyCopy = (status: string) =>
  `Only a draft that has never started can start this way. The test is currently ${status === 'draft' ? 'a draft' : status}.`
export const stoppedCopy = (date: string | null) => `Stopped${date ? ` ${date}` : ''}. You can edit the versions, goal, audience or length. Starting again resets the results.`
export const decidedCopy = (date: string | null, winner: string) => `Decided${date ? ` ${date}` : ''}: ${winner}.`
function daysToGoCopy(days: number | null, weekends: number | null): string | null {
  if (days === null) return null
  if (days === 0) return 'past the planned end'
  if (days === 1) return 'last planned day'
  if (weekends !== null) return `about ${weekends} ${weekends === 1 ? 'weekend' : 'weekends'} to go`
  return `about ${days} days to go`
}
export const runningCopy = (date: string | null, people: number | null, days: number | null, weekends: number | null = null) => [
  date ? `Running since ${date}` : READINESS_COPY.running,
  people === null ? null : `${people.toLocaleString('en-US')} people so far`,
  daysToGoCopy(days, weekends),
].filter(Boolean).join(' · ')

export const lastBlockPlacementCopy = (name: string, removingPage = false, status = 'running') => removingPage
  ? `“${name}” is ${status} and this page is the only published place it appears. Stop the test first.`
  : `“${name}” is ${status} and this is the only published place it appears. Stop the test, or keep its block on this page.`

export const hiddenBlockPlacementCopy = (name: string, status = 'running') => `“${name}” is ${status} and this is the only published place it appears. Stop the test first, or keep its block visible on this page.`

export const bulkBlockRemovalCopy = (name: string, status = 'running') => `“${name}” is ${status} and the pages in this change are the only published places it appears. Stop the test first.`

export const pendingBlockRemovalCopy = (name: string, status = 'running') => `“${name}” is ${status} and the pages in this change are the only published places it appears. Stop the test first, or change these pages one at a time.`

/** After archive the guard protects the winner and the Original; only the winner page is "the winner". */
export const pageGuardCopy = (name: string, status: 'running' | 'paused' | 'decided' | 'archived', role: 'winner' | 'original' = 'winner') => status === 'archived'
  ? role === 'original'
    ? `This page's address now shows the winner of the finished test "${name}". Use "Release pages" on the test to free it.`
    : `This page is shown at other addresses because the finished test "${name}" made it the winner. Use "Release pages" on the test to free it.`
  : status === 'decided'
    ? `This page is part of the decided test "${name}". Choose "Make it the content" or "Discard winner" on the test before you delete, rename or unpublish it.`
    : `This page is part of the ${status} test "${name}". Stop the test before you delete, rename or unpublish it.`
export const versionPageUnavailableCopy = (path: string, status = 'running') => `${path} isn't published, so visitors assigned to it see an error. Republish it, or ${status === 'decided' ? 'discard the winner' : 'stop the test'}.`
export const versionPageUncheckedCopy = (path: string, status = 'running') => `Couldn't check whether ${path} is published. Check that it is still published, or ${status === 'decided' ? 'discard the winner' : 'stop the test'}.`

export const sameAddressCopy = (label: string, other: string, path: string) => `${label} has the same address (${path}) as ${other}. Choose a different page.`
export const identicalVersionCopy = (version: string, control: string) => `${version} looks the same as ${control}, so the test would compare nothing. Change it before you start.`

/** Keep named actions aligned with the actual transition buttons. */
export function placementGuardCopy(page: { name: string; status: string }, block: { name: string; status: string }, preExisting: boolean): string {
  const action = (test: { name: string; status: string }) => (test.status === 'running' || test.status === 'paused') ? `stop ${test.name}` : `choose "Make it the content" or "Discard winner" on ${test.name}`
  return preExisting
    ? `This page is in two tests that change it, ${page.name} and ${block.name}. Before you publish, ${action(page)} or ${action(block)}.`
    : `This page is part of the ${page.status} test ${page.name}, so a block from another test can't be added to it. Finish one of the tests first.`
}

export function interactingTestsCopy(page: string, state: string, name: string, version = false): string {
  return `This test uses ${page}, which the ${state} test ${name} also changes. Finish one of them first${version ? `, or remove its block from ${page}` : ''}.`
}

export const goalInSomeVersionsCopy = (name = 'This goal') => `${name} appears in some versions but not all, so the comparison wouldn't be fair. Add it to every version, or choose another goal.`
export function asymmetricGoalsCopy(detail: unknown): string {
  return (Array.isArray(detail) && detail.length ? detail : [detail]).map(item => {
    const name = item && typeof item === 'object' && 'name' in item ? item.name : undefined
    return goalInSomeVersionsCopy(typeof name === 'string' && name.trim() ? name.trim() : undefined)
  }).join('\n')
}
export const placementUncheckedCopy = (page: string) => `${page} couldn't be checked, so the test can't confirm every version shows the same goals. Check that you can open it.`

export const moreBlockers = (count: number) => `and ${count} more`
/** The action bar's pointer to the problems its sections already show. */
export const fixBeforeStart = (count: number) => count === 1 ? 'Fix 1 thing before you can start' : `Fix ${count} things before you can start`

export const unpublishedPlacementsCopy = (detail?: unknown) => (Array.isArray(detail) && detail.length ? detail : [detail]).map(placement => {
  const title = placement && typeof placement === 'object' && typeof placement.title === 'string' && placement.title.trim() ? placement.title.trim() : 'this page'
  return unpublishedPlacementCopy(title)
}).join('\n')
export const unpublishedPlacementCopy = (title = 'this page') => `The block you're testing is only on a draft of ${title}. Publish the page before you start.`

export const finishEditCopy = (field: string) => `Finish your edit to “${field}” before starting the test.`

export const duplicateVersionCopy = (page: string) => `The Test block on ${page} has the same version twice. Remove the extra version.`
