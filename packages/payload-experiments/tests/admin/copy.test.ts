import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { helperPaths, helperStrings } from './copySources.js'
import { DEFAULT_SEQUENTIAL_TUNING_PARAMETER } from '../../src/constants.js'
import { ADVANCED_COPY } from '../../src/testSurface/copy/advanced.js'
import * as puckCopy from '../../src/puck/copy.js'
import * as puckEditorCopy from '../../src/puck/editor/copy.js'
import * as clickGoalCopy from '../../src/goals/picker/copy.js'
import * as labels from '../../src/testSurface/labels.js'
import { STATUS_TOOLTIPS } from '../../src/admin/copy/status.js'
import { API_MESSAGES, refusalMessage } from '../../src/testSurface/copy/common.js'
import { PAGE_COPY } from '../../src/testSurface/copy/pages.js'
import { controlVersionName } from '../../src/labels/arms.js'
import type { ArmKey, ExperimentKind, Status } from '../../src/types/contracts.js'
import type { VerdictCode } from '../../src/types/snapshot.js'

test.each([
  [undefined, 'the Original', 'The Original'],
  ['Original', 'the Original', 'The Original'],
  ['original', 'the original', 'The original'],
  ['ORIGINAL', 'the ORIGINAL', 'The ORIGINAL'],
] as const)('uses the default article for control label %s', (label, inline, sentenceStart) => {
  expect(controlVersionName(label)).toBe(inline)
  expect(controlVersionName(label, true)).toBe(sentenceStart)
})

test('capitalizes a lowercase custom control name only at sentence start', () => {
  expect(controlVersionName('current page')).toBe('current page')
  expect(controlVersionName('current page', true)).toBe('Current page')
})

test.each([
  ['copyChanged', 'Old hero', 'The test, Old hero, or the proposed address changed. Check the latest details before making the copy.'],
  ['copyAsk', 'Old hero', 'Ask someone with permission to make a copy of Old hero.'],
  ['copyContent', 'Old hero', 'Copy the content from Old hero.'],
  ['copyChooseOriginal', 'Old hero', 'Choose Old hero before making a test version.'],
  ['copyRouting', 'Old hero', "During the test, visitors stay at Old hero's address while the test uses the copy's address behind the scenes."],
  ['copyLocalized', 'current page', 'Current page has fields for different languages, so make the copy in the page editor.'],
  ['copyEmbeddedTest', 'current page', 'Current page contains a test block, so make the copy in the page editor.'],
] as const)('%s uses the saved control label %s', (message, label, expected) => {
  expect(PAGE_COPY[message](label)).toBe(expected)
})

test.each([
  ['not-found', 422], [undefined, 404], ['not-found', 404],
] as const)('not-found copy ignores server text for code %s and status %s', (code, status) => {
  for (const message of ['Metric not found', 'The phase record was not found.', 'Round not found', 'Experiment not found']) {
    expect(refusalMessage(code, status, message, { notFound: 'Choose another goal.' })).toBe('Choose another goal.')
    expect(refusalMessage(code, status, message)).toBe(API_MESSAGES.notFound)
  }
})
test.each([
  ['unauthenticated', 422, API_MESSAGES.unauthenticated], [undefined, 401, API_MESSAGES.unauthenticated],
  ['commit-unverified', 500, API_MESSAGES.commitUnverified],
  ['not-implemented', 422, API_MESSAGES.notImplemented], [undefined, 501, API_MESSAGES.notImplemented],
  ['forbidden', 422, API_MESSAGES.forbidden], [undefined, 403, API_MESSAGES.forbidden],
  ['invalid-status', 409, 'Server explanation'], ['future-code', 422, 'Server explanation'],
] as const)('not-found overrides leave code %s and status %s unchanged', (code, status, expected) => {
  expect(refusalMessage(code, status, 'Server explanation', { notFound: 'Choose another goal.' })).toBe(expected)
})
test('other uncoded refusals retain the generic fallback', () => {
  expect(refusalMessage(undefined, 400, undefined, { notFound: 'Choose another goal.' })).toBe(API_MESSAGES.failed)
})

test.each(['toString', 'constructor'])('refusal codes ignore inherited %s', code => {
  expect(refusalMessage(code, 422, 'Server explanation', { codes: {}, fallback: 'Try again.' })).toBe('Try again.')
  expect(refusalMessage(code, 422, 'Server explanation', { codes: {} })).toBe('Server explanation')
  expect(refusalMessage(code, 422, undefined, { codes: { [code]: 'Authored copy' } })).toBe('Authored copy')
})

function checkStrings(value: unknown) {
  if (typeof value === 'string') expect(value, value).not.toMatch(/\b(arms?|phases?|experiments?)\b/i)
  else if (value && typeof value === 'object') for (const item of Object.values(value)) checkStrings(item)
}
function modules(directory: URL): URL[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory)
    return entry.isDirectory() ? modules(url) : entry.name.endsWith('.ts') ? [url] : []
  })
}
test('all copy exports and label maps use user language', async () => {
  for (const url of [...modules(new URL('../../src/admin/copy/', import.meta.url)), ...modules(new URL('../../src/testSurface/copy/', import.meta.url))]) {
    checkStrings(await import(/* @vite-ignore */ fileURLToPath(url)))
  }
  checkStrings(labels)
  checkStrings(puckCopy)
  checkStrings(puckEditorCopy)
  checkStrings(clickGoalCopy)
  for (const code of ['not-found', 'commit-unverified', 'not-implemented', 'forbidden', 'other']) checkStrings(refusalMessage(code, 422))
})
const armKeys = { control: 'Original', variantA: 'Variant A', variantB: 'Variant B', variantC: 'Variant C', holdout: 'Holdout' } satisfies Record<ArmKey, string>
const statuses = { draft: 'Draft', running: 'Running', paused: 'Paused', stopped: 'Stopped', decided: 'Decided', archived: 'Archived' } satisfies Record<Status, string>
const verdicts = {
  unavailable: 'Results unavailable', 'data-problem': 'Check the data', 'guardrail-failing': 'An important outcome got worse',
  collecting: 'Collecting results', 'original-better': 'Control is better', 'worse-none-better': 'No better option',
  winner: 'A winner', mixed: 'Mixed results', 'keep-running': 'Keep running', 'no-difference': 'No clear difference',
  'rollout-collecting': 'Collecting results after shipping', 'rollout-readout': 'Results after shipping',
} satisfies Record<VerdictCode, string>
const kinds = { block: 'Block on a page', page: 'Whole page', flag: 'Setting in code', code: 'Developer code' } satisfies Record<ExperimentKind, string>
test('labels cover the type vocabulary', () => {
  for (const key of Object.keys(armKeys) as ArmKey[]) { expect(labels.armLabel(key, 'Stored')).toBe(armKeys[key]); checkStrings(labels.armLabel(key)) }
  for (const status of Object.keys(statuses) as Status[]) expect(labels.statusLabel(status)).toBe(statuses[status])
  expect(labels.statusLabel('scheduled')).toBe('Scheduled')
  for (const code of Object.keys(verdicts) as VerdictCode[]) expect(labels.verdictCodeLabel(code, 'Control')).toBe(verdicts[code])
  for (const kind of Object.keys(kinds) as ExperimentKind[]) expect(labels.kindLabel(kind)).toBe(kinds[kind])
  expect(labels.phaseKindLabel('test')).toBe('during the test')
  expect(labels.phaseKindLabel('rollout')).toBe('after shipping')
  expect(labels.armLabel('legacy', 'New design')).toBe('New design')
  expect(labels.armLabel('legacy')).toBe('legacy')
  expect(labels.armLabel('toString')).toBe('toString')
})
test('status tooltips are verbatim', () => {
  expect({ ...STATUS_TOOLTIPS, stopped: STATUS_TOOLTIPS.stopped() }).toEqual({ draft: 'Draft', scheduled: 'Scheduled', running: 'Running',
    paused: 'Paused — everyone sees the Original', stopped: 'Stopped — everyone sees the Original',
    decided: 'Decided — everyone sees the winner', decidedWithHoldout: 'Decided — everyone sees the winner, except the holdout', archived: 'Archived' })
})

test('automatic sequential tuning copy matches the analysis default', () => {
  expect(ADVANCED_COPY.automaticTuning).toBe(`Automatic (${DEFAULT_SEQUENTIAL_TUNING_PARAMETER.toLocaleString('en-US')})`)
})

function helperCopyHits(source: string, path?: string) {
  return helperStrings(source, path).filter(value => /\b(arms?|phases?|experiments?)\b/i.test(value))
}

test('all admin and Puck helper copy says test, not experiment', () => {
  expect(helperPaths.flatMap(path => helperCopyHits(readFileSync(path, 'utf8'), path)
    .map(value => ({ path, value })))).toEqual([])
})

test('only surfaceUrls admin paths are excluded from helper copy', () => {
  const path = fileURLToPath(new URL('../../src/testSurface/surfaceUrls.ts', import.meta.url))
  for (const [source, literal] of [
    ["export const home = () => '/collections/xp-experiments'", '/collections/xp-experiments'],
    ['export const home = () => `/collections/xp-experiments${query}`', '/collections/xp-experiments'],
    ['export const newGoal = () => `/experiments/goals/new${query}`', '/experiments/goals/new'],
  ] as const) {
    expect(helperCopyHits(source, path)).toEqual([])
    expect(helperCopyHits(source, 'other.ts')).toEqual([literal])
  }
  expect(helperCopyHits("export const title = () => 'Choose an experiment'", path)).toEqual(['Choose an experiment'])
})

test('only the approved Puck integration name is developer metadata', () => {
  const source = "export function integration() { return { name: 'experiments', title: 'Choose an experiment' } }"
  for (const file of ['puck/integration.ts', 'puck/editor/integration.ts']) {
    const path = fileURLToPath(new URL(`../../src/${file}`, import.meta.url))
    expect(helperCopyHits(source, path)).toEqual(['Choose an experiment'])
    expect(helperCopyHits("export const label = () => ({ name: 'Choose an experiment' })", path)).toEqual(['Choose an experiment'])
  }
  expect(helperCopyHits(source)).toEqual(['experiments', 'Choose an experiment'])
})

test.each([
  "export const label = () => 'Choose an experiment'",
  "function fail() { throw new Error('Choose an experiment') }",
  "function label(note: string = 'Choose an experiment') { return note }",
  "export const label = (note: string = 'Choose an experiment') => note",
  "export const PLANTED = ['Choose an experiment', 'Choose a version.']",
  "const CODE_MESSAGES: Record<string, string> = { noTest: 'Choose an experiment' }; export const label = c => CODE_MESSAGES[c]",
  "function fail() { throw new TypeError('Choose an experiment') }",
  "function fail(reject) { reject(new Error('Choose an experiment')) }",
  "const error = { message: 'Choose an experiment' }",
])('helper test-vocabulary gate reports planted copy: %s', source => {
  expect(helperCopyHits(source)).toEqual(['Choose an experiment'])
})
