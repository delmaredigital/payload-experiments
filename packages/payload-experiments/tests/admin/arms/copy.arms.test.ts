import { expect, test } from 'vitest'
import type { ArmIssueCode } from '../../../src/types/endpoints.js'
import { ARMS_COPY, GROUP_LABELS, ISSUE_COPY, issueMessage } from '../../../src/testSurface/copy/arms.js'

const codes: ArmIssueCode[] = ['weights-total', 'control-count', 'control-first', 'holdout-last', 'holdout-count', 'variant-count', 'duplicate-key', 'duplicate-slot', 'slot-required', 'invalid-key']
test('copy covers all ten shared issue codes and uses user vocabulary', () => {
  expect(Object.keys(ISSUE_COPY).sort()).toEqual([...codes].sort())
  expect(Object.keys(ISSUE_COPY)).toHaveLength(10)
  const { holdout, ...copy } = ARMS_COPY
  const issues = codes.map(code => issueMessage({ code, message: '' }, 100))
  for (const value of [...issues, ...Object.values(copy), holdout('Control'), ...Object.values(GROUP_LABELS)]) expect(value).not.toMatch(/\b(arms?|phases?)\b/i)
})

test.each([undefined, 'Old hero'])('control count describes the role with label %s', label => {
  expect(issueMessage({ code: 'control-count', message: '' }, 100, label)).toBe('Include exactly one version that visitors see today.')
})
test('control order uses the saved name for the control', () => {
  const issue = { code: 'control-first', message: '' }
  expect(issueMessage(issue, 100)).toBe('Put the Original first.')
  expect(issueMessage(issue, 100, 'Old hero')).toBe('Put Old hero first.')
})
test('required copy is verbatim and unknown codes fall back to server messages', () => {
  expect(ISSUE_COPY['invalid-key']).toBe('Use the standard group names: Original, Variant A–C, Holdout.')
  expect(issueMessage({ code: 'weights-total', message: 'server' }, 90)).toBe('Weights must add up to 100%. They add up to 90% now.')
  expect(issueMessage({ code: 'future-code', message: 'Server explanation.' }, 100)).toBe('Server explanation.')
  expect(ARMS_COPY.holdout('Control')).toBe('The holdout sees Control and is measured but not compared during the test. After you decide, it keeps seeing Control so the winner can be compared with it.')
})
