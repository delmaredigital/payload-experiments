import { expect, test } from 'vitest'
import { compileManifest, type ManifestInputExperiment } from '../../src/manifest/compile.js'
import type { ExperimentSchedule } from '../../src/schedule/types.js'

const schedule: ExperimentSchedule = {
  startAt: '2026-12-04T18:30:00-05:00', endAt: '2026-12-28T00:00:00-05:00',
  timeZone: 'America/New_York', windows: [{ days: ['sat', 'sun'], from: '09:00', to: '21:00' }],
}
const startedAt = '2026-12-04T23:30:00.000Z'
const arms = [
  { key: 'control', kind: 'control', weight: 40, label: 'Original' },
  { key: 'variantA', kind: 'variant', weight: 50, label: 'Variant A' },
  { key: 'holdout', kind: 'holdout', weight: 10, label: 'Holdout' },
] satisfies ManifestInputExperiment['arms']
const phase = { phase: 1, phaseKind: 'test' as const, seed: 'schedule|', arms, allocation: 100, targeting: [], startedAt, schedule }
const experiment: ManifestInputExperiment = {
  id: 1, slug: 'scheduled', kind: 'code', status: 'running', unitType: 'visitor',
  exposurePolicy: 'manual', arms, currentPhase: phase,
}
const compile = (e: ManifestInputExperiment, now = '2026-12-04T12:00:00.000Z') =>
  compileManifest({ experiments: [e], flagDefaults: {} }, 1, { now: () => new Date(now) }).experiments

test('paused tests are omitted even when their phase is still open', () => {
  expect(compile({ ...experiment, status: 'paused' })).toEqual([])
})

test('running tests compile the frozen phase schedule using ISO bounds', () => {
  const input = { ...experiment, schedule: { ...schedule, timeZone: 'UTC', windows: [] } }
  expect(compile(input, '2026-12-05T00:00:00.000Z')[0]?.active).toEqual({
    from: startedAt, to: '2026-12-28T05:00:00.000Z', tz: 'America/New_York', windows: schedule.windows,
  })
})

test('a future phase start supplies an activity bound even without a schedule', () => {
  const input = { ...experiment, currentPhase: { ...phase, schedule: null } }
  expect(compile(input)[0]?.active).toEqual({ from: startedAt, tz: 'UTC', windows: [] })
  expect(compile(input, startedAt)[0]).not.toHaveProperty('active')
})

test('a future phase start also takes precedence over an earlier schedule start', () => {
  const futureStart = '2026-12-06T15:00:00.000Z'
  const input = { ...experiment, currentPhase: { ...phase, startedAt: futureStart } }
  expect(compile(input)[0]?.active?.from).toBe(futureStart)
})

test('a resume preserves the frozen schedule and supplies its own receipt boundary', () => {
  const to = '2026-12-06T15:00:00.000Z'
  const input = { ...experiment, currentPhase: { ...phase, pauses: [{ from: '2026-12-06T14:55:00.000Z', to, by: 'editor' }] } }
  expect(compile(input, to)[0]).toMatchObject({ resumedAt: to, active: { from: startedAt } })
})

test.each(['test', 'rollout'] as const)('decided %s entries drop the test schedule', phaseKind => {
  const [entry] = compile({ ...experiment, status: 'decided', decision: { winnerArm: 'variantA' },
    currentPhase: { ...phase, phaseKind }, lastTestPhase: phase })
  expect(entry).toMatchObject({ status: 'decided', winnerArm: 'variantA', phaseKind })
  expect(entry).not.toHaveProperty('active')
})
