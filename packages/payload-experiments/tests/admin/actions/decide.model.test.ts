import { expect, test } from 'vitest'
import type { Snapshot } from '../../../src/types/snapshot.js'
import T1 from '../../_fixtures/snapshots/T1.json'
import T2 from '../../_fixtures/snapshots/T2.json'
import T3 from '../../_fixtures/snapshots/T3.json'
import T4 from '../../_fixtures/snapshots/T4.json'
import T7 from '../../_fixtures/snapshots/T7.json'
import T9 from '../../_fixtures/snapshots/T9.json'
import T10 from '../../_fixtures/snapshots/T10.json'
import { decideState, noClearWinnerCaution } from '../../../src/testSurface/actions/decide.model.js'
import { expectedConfirm } from '../../../src/transitions/confirmPhrases.js'

const arms = [{ key: 'control' }, { key: 'variantA' }, { key: 'holdout' }]
const state = (snapshot: Snapshot | null, chosenArm: string | null = 'variantA', note = '', typed = '') => decideState({ snapshot, arms, chosenArm, note, typed })
test('prefills recommendation, labels options and excludes holdout', () => {
  const result = state(T7 as unknown as Snapshot)
  expect(result.prefill).toBe(T7.verdict.recommendedArm)
  expect(result.options).toEqual([{ value: 'control', label: 'Original' }, { value: 'variantA', label: 'Variant A' }])
  expect(result.guarded).toBe(false)
  expect(result.canSubmit).toBe(true)
  expect(result.body).toEqual({ winnerArm: 'variantA' })
  expect(state(T7 as unknown as Snapshot, 'holdout').canSubmit).toBe(false)
})
test('no results, no recommendation, and a different choice explain the guard', () => {
  expect(state(null).reason).toBe('There are no results yet.')
  expect(state(null).prefill).toBeNull()
  expect(state({ ...T7, verdict: { ...T7.verdict, recommendedArm: null } } as unknown as Snapshot).reason).toBe("The results don't recommend a version yet.")
  expect(state(T7 as unknown as Snapshot, 'control').reason).toBe('You chose a different version than the results recommend.')
})
// The dialog shows the sentence the results page shows: reworded from the stored numbers, or
// the stored sentence when a needed fact (here, the version names for T3) is missing.
const PAGE_HEADLINES = new Map<unknown, string>([
  [T1, "Results can't be shown: Registrations couldn't be read. Refresh results. If this keeps happening, contact a developer."],
  [T2, "Data problem: visitors aren't being split the way you set. Don't trust these results. Ask a developer to check for caching, a page placed twice, or automated traffic."],
  [T3, T3.verdict.headline],
  [T4, 'Collecting data.'],
])
test.each([T1, T2, T3, T4])('row $verdict.row is guarded', fixture => {
  const snapshot = fixture as unknown as Snapshot
  const result = state(snapshot, snapshot.verdict.recommendedArm)
  expect(result.guarded).toBe(true)
  expect(state(snapshot, 'variantA').reason).toBe(PAGE_HEADLINES.get(fixture))
  expect(state(snapshot, 'control').reason).toBe(PAGE_HEADLINES.get(fixture))
  expect(state(snapshot, null).reason).toBeNull()
  expect(state(snapshot, null).canSubmit).toBe(false)
})
test('guard requires nonblank note and shared exact phrase after trim', () => {
  const phrase = expectedConfirm('decide', 'Variant A')
  expect(state(null, 'variantA', 'reason', phrase.toLowerCase()).canSubmit).toBe(false)
  expect(state(null, 'variantA', '  ', phrase).canSubmit).toBe(false)
  expect(state(null, null, 'reason', phrase).canSubmit).toBe(false)
  expect(state(null, 'variantA', ' reason ', ` ${phrase} `)).toMatchObject({
    canSubmit: true, body: { winnerArm: 'variantA', note: 'reason', confirmation: phrase },
  })
})

test.each([null, T1, T2, T3, T4, T7])('no group chosen has no reason and cannot submit', fixture => {
  expect(state(fixture as unknown as Snapshot | null, null)).toMatchObject({ reason: null, canSubmit: false })
})
test('stored labels are trimmed for options and confirmation, with fixed-name fallback', () => {
  const renamed = [{ key: 'control', label: '  ' }, { key: 'variantA', label: ' Short headline ' }]
  const result = decideState({ snapshot: null, arms: renamed, chosenArm: 'variantA', note: 'Reviewed', typed: ' Short headline ' })
  expect(result.options).toEqual([{ value: 'control', label: 'Original' }, { value: 'variantA', label: 'Short headline' }])
  expect(result.phrase).toBe(expectedConfirm('decide', 'Short headline'))
  expect(result.canSubmit).toBe(true)
  expect(result.body.confirmation).toBe('Short headline')
})

test('the guard reason uses the round\'s version names and reads as stopped once the round is over', () => {
  const named = [{ key: 'control', label: 'Original form', kind: 'control' }, { key: 'variantA', label: 'Shorter form', kind: 'variant' }]
  const guarded = (snapshot: unknown, ended: boolean, refresh?: 'here' | 'results-page' | 'ask' | 'developer') =>
    decideState({ snapshot: snapshot as Snapshot, arms: named, chosenArm: 'variantA', note: '', typed: '', ended, refresh }).reason
  expect(guarded(T3, false)).toBe('Stop: Shorter form is making Completed lessons worse.')
  expect(guarded(T4, false)).toBe('Collecting data.')
  expect(guarded(T4, true)).toBe('Stopped before enough data was collected.')
  expect(guarded(T1, false, 'results-page')).toBe("Results can't be shown: Registrations couldn't be read. Refresh results on the test's results page. If this keeps happening, contact a developer.")
})

const named = [{ key: 'control', label: 'Original form', kind: 'control' }, { key: 'variantA', label: 'Shorter form', kind: 'variant' }]
const goal = (direction?: 'decrease') => [{ metricId: 'registrations', name: 'Registrations', kind: 'binomial' as const, role: 'primary' as const, ...(direction ? { direction } : {}) }]
const withLift = (snapshot: unknown, lift: number) => {
  const copy = structuredClone(snapshot) as Snapshot
  copy.metrics.find(metric => metric.role === 'primary')!.comparisons[0]!.lift = lift
  return copy
}
test('with no clear winner the caution names the version ahead on the main goal, from its stored change and direction', () => {
  expect(noClearWinnerCaution(T9 as unknown as Snapshot, named, goal())).toBe('No clear winner yet. Shorter form is ahead, but this could be chance.')
  expect(noClearWinnerCaution(T4 as unknown as Snapshot, named, goal())).toBe('No clear winner yet. Shorter form is ahead, but this could be chance.')
  // Less is better: a rise puts the Original ahead.
  expect(noClearWinnerCaution(T9 as unknown as Snapshot, named, goal('decrease'))).toBe('No clear winner yet. Original form is ahead, but this could be chance.')
  expect(noClearWinnerCaution(withLift(T9, -0.05), named, goal())).toBe('No clear winner yet. Original form is ahead, but this could be chance.')
  expect(noClearWinnerCaution(withLift(T9, 0), named, goal())).toBe('No clear winner yet, so this is a judgment call.')
  // Without the round's goal there is no direction, so no version is named.
  expect(noClearWinnerCaution(T9 as unknown as Snapshot, named, undefined)).toBe('No clear winner yet, so this is a judgment call.')
  expect(noClearWinnerCaution(T9 as unknown as Snapshot, named, [])).toBe('No clear winner yet, so this is a judgment call.')
})
test('the caution is only for no clear winner, and only once someone has taken part', () => {
  for (const snapshot of [T3, T7, T10]) expect(noClearWinnerCaution(snapshot as unknown as Snapshot, named, goal())).toBeNull()
  expect(noClearWinnerCaution(null, named, goal())).toBeNull()
  const empty = structuredClone(T9) as unknown as Snapshot
  empty.exposures.total = 0
  expect(noClearWinnerCaution(empty, named, goal())).toBeNull()
})
test('the caution replaces the no-recommendation guard sentence but keeps the results page sentence', () => {
  const nine = decideState({ snapshot: T9 as unknown as Snapshot, arms: named, chosenArm: 'variantA', note: '', typed: '', metrics: goal() })
  expect(nine.caution).toBe('No clear winner yet. Shorter form is ahead, but this could be chance.')
  expect(nine.reason).toBeNull()
  // The guard itself still applies.
  expect(nine.guarded).toBe(true)
  const four = decideState({ snapshot: T4 as unknown as Snapshot, arms: named, chosenArm: 'variantA', note: '', typed: '', metrics: goal() })
  expect(four.reason).toBe('Collecting data.')
})
