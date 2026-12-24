import { expect, test } from 'vitest'
import { recommendation } from '../../../../src/testSurface/surface/results/recommendation.model.js'
import { fixture, fixtures, phaseFor } from '../../results/fixtures.js'

test.each(Object.keys(fixtures))('%s adds only guidance missing from the verdict', name => {
  const snapshot = fixture(name)
  const status = name === 'T4-stopped' ? 'stopped' : snapshot.phaseKind === 'rollout' ? 'decided' : 'running'
  const expected = name === 'T4' ? 'About 24,000 people needed in total to be sure.'
    : name === 'T10' ? 'Keep Original form, or test a bigger change.' : null
  expect(recommendation({ snapshot, phase: phaseFor(snapshot), status, isDecidedTestRound: false })).toBe(expected)
})

test('a running sample estimate excludes the holdout and uses only the stored requirement', () => {
  const snapshot = fixture('T4'), phase = phaseFor(snapshot)
  const context = { snapshot, phase, status: 'running', isDecidedTestRound: false } as const
  snapshot.power.exposuresNeededPerArm = 1234.7
  expect(recommendation(context)).toBe('About 2,469 people needed in total to be sure.')
  snapshot.power.exposuresNeededPerArm = null
  expect(recommendation(context)).toBeNull()
})

test('the no-difference action uses the saved control label and is omitted after a decision', () => {
  const snapshot = fixture('T10'), phase = phaseFor(snapshot)
  phase.arms.find(arm => arm.kind === 'control')!.label = 'Current form'
  expect(recommendation({ snapshot, phase, status: 'stopped', isDecidedTestRound: false })).toBe('Keep Current form, or test a bigger change.')
  expect(recommendation({ snapshot, phase, status: 'decided', isDecidedTestRound: true })).toBeNull()
})
