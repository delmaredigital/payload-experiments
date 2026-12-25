import { expect, test } from 'vitest'
import { availableActions, type ContentReport } from '../../../src/testSurface/actions/actions.model.js'
import { contentDone } from '../../../src/contentDone.js'
import { decideCopy, makeContentCopy, releaseCopy } from '../../../src/testSurface/copy/actions.js'

type Input = Parameters<typeof availableActions>[0]
type Case = { name: string; input: Partial<Input>; expected: Array<[string, string, string]> }
const arms = [{ key: 'control' }, { key: 'variantA', label: ' Short headline ' }, { key: 'holdout' }]
const ok = { collection: 'pages', id: 1, ok: true }
const failed = { collection: 'pages', id: 2, ok: false }
const cases: Case[] = [
  { name: 'draft', input: { status: 'draft' }, expected: [['start', 'Start', 'primary'], ['delete', 'Delete test', 'danger']] },
  { name: 'running', input: { status: 'running' }, expected: [['decide', 'Decide', 'primary'], ['pause', 'Pause', 'secondary'], ['add-metric', 'Add a goal', 'secondary'], ['allocate', 'Let more people in', 'secondary'], ['stop', 'Stop', 'danger']] },
  { name: 'running with everyone taking part', input: { status: 'running', allocation: 100 }, expected: [['decide', 'Decide', 'primary'], ['pause', 'Pause', 'secondary'], ['add-metric', 'Add a goal', 'secondary'], ['stop', 'Stop', 'danger']] },
  { name: 'running with room to grow', input: { status: 'running', allocation: 60 }, expected: [['decide', 'Decide', 'primary'], ['pause', 'Pause', 'secondary'], ['add-metric', 'Add a goal', 'secondary'], ['allocate', 'Let more people in', 'secondary'], ['stop', 'Stop', 'danger']] },
  { name: 'stopped', input: { status: 'stopped' }, expected: [['start', 'Start a new round', 'secondary'], ['decide', 'Decide', 'primary'], ['archive', 'Archive', 'secondary']] },
  { name: 'archived', input: { status: 'archived' }, expected: [['delete', 'Delete test', 'danger']] },
  { name: 'draft without permission', input: { status: 'draft', canManage: false }, expected: [] },
  { name: 'running without permission', input: { status: 'running', canManage: false }, expected: [] },
  { name: 'stopped without permission', input: { status: 'stopped', canManage: false }, expected: [] },
  { name: 'decided without permission', input: { canManage: false }, expected: [] },
  { name: 'block, variant, open holdout, absent report', input: { kind: 'block' }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'page, variant, open holdout', input: { kind: 'page' }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'flag, variant, open holdout', input: { kind: 'flag' }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'code, variant, open holdout', input: { kind: 'code' }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['discard', 'Discard winner', 'danger'], ['hard-coded', 'The developer has hard-coded Short headline', 'primary']] },
  { name: 'no holdout', input: { arms: arms.slice(0, 2) }, expected: [['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'Original wins', input: { decision: { winnerArm: 'control' } }, expected: [['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'no winner', input: { decision: { winnerArm: null } }, expected: [['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'released holdout', input: { decision: { winnerArm: 'variantA', holdoutReleasedAt: '2026-10-30' } }, expected: [['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'empty array report', input: { decision: { winnerArm: 'variantA', contentReport: [] } }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['after-content', 'Finish archiving', 'secondary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'empty docs report', input: { decision: { winnerArm: 'variantA', contentReport: { docs: [] } } }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['after-content', 'Finish archiving', 'secondary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'all-ok array report', input: { decision: { winnerArm: 'variantA', contentReport: [ok] } }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['after-content', 'Finish archiving', 'secondary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'all-ok docs report', input: { decision: { winnerArm: 'variantA', contentReport: { docs: [ok] } } }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['after-content', 'Finish archiving', 'secondary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'some-failed array report', input: { decision: { winnerArm: 'variantA', contentReport: [ok, failed] } }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'some-failed docs report', input: { decision: { winnerArm: 'variantA', contentReport: { docs: [ok, failed] } } }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['make-content', 'Make it the content', 'primary'], ['discard', 'Discard winner', 'danger']] },
  { name: 'code after content', input: { kind: 'code', decision: { winnerArm: 'variantA', contentReport: [ok] } }, expected: [['release-holdout', 'Release holdout', 'secondary'], ['after-content', 'Finish archiving', 'secondary'], ['discard', 'Discard winner', 'danger'], ['hard-coded', 'The developer has hard-coded Short headline', 'primary']] },
  { name: 'code Original without holdout', input: { kind: 'code', arms: arms.slice(0, 2), decision: { winnerArm: 'control' } }, expected: [['discard', 'Discard winner', 'danger'], ['hard-coded', 'The developer has hard-coded Original', 'primary']] },
]

test.each(cases)('$name: literal ordered ids, labels and tones', ({ input, expected }) => {
  const actions = availableActions({ status: 'decided', kind: 'block', arms, decision: { winnerArm: 'variantA' }, canManage: true, ...input })
  expect(actions.map(({ id, label, tone }) => [id, label, tone])).toEqual(expected)
  for (const action of actions) expect(action.confirm.title).toBe(action.id === 'hard-coded' ? 'Confirm permanent winner' : action.label)
})

test('transition copy and archive modes', () => {
  const actions = availableActions({ status: 'stopped', kind: 'block', arms, canManage: true })
  expect(actions[0]?.confirm.body).toBe('Visitors will start seeing test versions again. New results go into a new round, and earlier results are kept.')
  expect(actions[2]?.archive).toEqual({ mode: 'stopped' })
  expect(availableActions({ status: 'running', kind: 'block', arms, canManage: true }).at(-1)?.confirm.body)
    .toBe('Visitors will go back to Original. The test stops collecting data and keeps its results. Starting again begins a new round.')
  const decided = availableActions({ status: 'decided', kind: 'code', arms, canManage: true,
    decision: { winnerArm: 'variantA', contentReport: [ok] } })
  expect(decided.map(action => action.archive)).toEqual([undefined, { mode: 'after-content' }, { mode: 'discard' }, { mode: 'hard-coded' }])
  expect(decided[0]?.confirm.body).toBe('The holdout will see Short headline too. Measuring since shipping ends.')
  expect(decided[2]?.confirm.body).toBe('Visitors go back to Original. The test moves to Archived and keeps its results and decision note. You can then delete it.')
  expect(decided[3]?.confirm.phrase).toEqual({ action: 'hard-coded' })
})
test.each(['block', 'page', 'flag'] as const)('make-content copy for %s', kind => {
  const expected = kind === 'flag'
    ? "Saves Short headline's settings as the new defaults so the test can be archived."
    : kind === 'page' ? "Archives the test and keeps serving Short headline at the test's addresses. The pages and results are kept."
      : 'Copies Short headline into the page content so the test can be archived.'
  expect(makeContentCopy('Short headline', kind)).toBe(expected)
  expect(availableActions({ status: 'decided', kind, arms, canManage: true, decision: { winnerArm: 'variantA' } })
    .find(action => action.id === 'make-content')?.confirm.body).toBe(expected)
})
test('decide copy covers Original and variants with and without a holdout', () => {
  expect(decideCopy('Control', true, 'Control', true)).toBe('Everyone will see Control.')
  expect(decideCopy('Short headline', true, 'Control', false)).toBe('Everyone except the holdout will see Short headline. The holdout keeps seeing Control so we can measure the shipped change.')
  expect(decideCopy('Short headline', false, 'Control', false)).toBe('Everyone will see Short headline.')
  expect(releaseCopy('Short headline')).toBe('The holdout will see Short headline too. Measuring since shipping ends.')
})

test.each([
  ['all updated', { docs: [ok] }, true],
  ['updated and dismissed', { docs: [ok, { ...failed, dismissedAt: '2026-11-03T12:00:00Z' }] }, true],
  ['dismissed array report', [{ ...failed, dismissedAt: '2026-11-03T12:00:00Z' }], true],
  ['one outstanding failure', { docs: [ok, failed] }, false],
  ['empty', { docs: [] }, true],
  ['empty array', [], true],
  ['absent', undefined, false],
  ['null', null, false],
] as const)('contentDone: %s', (_name, report, done) => {
  expect(contentDone(report as ContentReport | null | undefined)).toBe(done)
})

test('a dismissed failure permits the existing after-content archive action', () => {
  const action = availableActions({ status: 'decided', kind: 'block', arms, canManage: true,
    decision: { winnerArm: 'variantA', contentReport: { docs: [ok, { ...failed, dismissedAt: '2026-11-03T12:00:00Z' }] } } })
    .find(action => action.id === 'after-content')
  expect(action?.archive).toEqual({ mode: 'after-content' })
})

test('a future start shows Schedule in draft and only Cancel schedule once reserved', () => {
  const now = Date.parse('2026-12-04T12:00:00Z')
  const schedule = { startAt: '2026-12-18T14:00:00Z', timeZone: 'America/New_York' }
  const input = { kind: 'block', canManage: true, schedule, now } as const
  expect(availableActions({ ...input, status: 'draft' })[0]).toMatchObject({
    id: 'start', label: 'Schedule', confirm: { body: 'Visitors will start seeing test versions on Dec 18, 9:00 AM ET.' },
  })
  expect(availableActions({ ...input, status: 'running', startedAt: schedule.startAt })).toMatchObject([
    { id: 'cancel-schedule', confirm: { body: 'The scheduled round will be removed. Any earlier results will be kept.' } },
  ])
  expect(availableActions({ ...input, status: 'running', startedAt: schedule.startAt, now: Date.parse(schedule.startAt) }).map(action => action.id))
    .toEqual(['decide', 'pause', 'add-metric', 'allocate', 'reschedule', 'stop'])
})

test('a paused round offers Resume, Stop, Decide, and goal and schedule edits', () => {
  expect(availableActions({ status: 'paused', kind: 'block', canManage: true, schedule: { endAt: '2026-12-18T14:00:00Z' } }).map(action => action.id))
    .toEqual(['resume', 'decide', 'add-metric', 'reschedule', 'stop'])
})

test('restart stays primary without results access and Resume leads a paused round', () => {
  const primary = (status: 'paused' | 'stopped', canReadResults: boolean) =>
    availableActions({ status, canManage: true, canReadResults, kind: 'block' }).filter(action => action.tone === 'primary').map(action => action.id)
  expect(primary('stopped', false)).toEqual(['start'])
  expect(primary('paused', true)).toEqual(['resume'])
})

test('the delete note rides only on an archive button, never on Make it the content or Discard winner', () => {
  const base = { status: 'decided' as const, kind: 'block' as const, arms, canManage: true }
  const hinted = (input: Partial<Input>) => availableActions({ ...base, ...input }).filter(action => action.hint).map(action => action.id)
  expect(hinted({ decision: { winnerArm: 'variantA' } })).toEqual([])
  expect(hinted({ decision: { winnerArm: 'variantA', contentReport: [ok] } })).toEqual(['after-content'])
  expect(hinted({ status: 'stopped' })).toEqual(['archive'])
})
