import { expect, test } from 'vitest'
import type { Arm, ArmKey, ArmKind } from '../../src/types/contracts.js'
import type { ArmIssueCode } from '../../src/types/endpoints.js'
import { addHoldout, checkArms } from '../../src/collections/experiments/armInvariants.js'

const arm = (key: ArmKey, weight: number, kind: ArmKind = key === 'control' ? 'control' : key === 'holdout' ? 'holdout' : 'variant'): Arm =>
  ({ key, kind, label: key, weight, ...(key === 'holdout' ? {} : { slot: key }) })
const valid = () => [arm('control', 45), arm('variantA', 45), arm('holdout', 10)]

const failures: Array<[ArmIssueCode, Arm[]]> = [
  ['weights-total', [arm('control', 99)]],
  ['control-count', [arm('variantA', 100)]],
  ['control-first', [arm('variantA', 50), arm('control', 50)]],
  ['holdout-last', [arm('control', 45), arm('holdout', 10), arm('variantA', 45)]],
  ['holdout-count', [arm('control', 80), arm('holdout', 10), arm('holdout', 10)]],
  ['variant-count', [arm('control', 20), arm('variantA', 20), arm('variantB', 20), arm('variantC', 20), arm('variantA', 20)]],
  ['duplicate-key', [arm('control', 50), arm('control', 50, 'variant')]],
  ['slot-required', [{ ...arm('control', 100), slot: undefined }]],
  ['duplicate-slot', [arm('control', 50), { ...arm('variantA', 50), slot: 'control' }]],
  ['invalid-key', [arm('unknown' as ArmKey, 100, 'control')]],
]
test.each(failures)('%s has a failing input', (code, arms) => {
  expect(checkArms(arms, 'block').map(issue => issue.code)).toContain(code)
})
test('valid 45/45/10 block experiment', () => expect(checkArms(valid(), 'block')).toEqual([]))
test('validation names the saved control in placement and holdout errors', () => {
  const control = { ...arm('control', 45), slot: undefined, label: 'Control' }
  const holdout = { ...arm('holdout', 10), slot: 'control' as const }
  const messages = checkArms([arm('variantA', 45), control, holdout], 'block').map(issue => issue.message)
  expect(messages).toEqual(['Control must be first.', 'Each version needs its own content area.', 'The Holdout has no content of its own; it sees Control.'])
  expect(messages.join(' ')).not.toContain('Original')
})
test('an invalid control label falls back to the default in the array validator', () => {
  const control = { ...arm('control', 50), label: 42 as unknown as string }
  expect(checkArms([arm('variantA', 50), control], 'block')).toEqual([
    { code: 'control-first', message: 'The Original must be first.' },
  ])
})
test.each([-1, 0.5, NaN, Infinity])('rejects invalid weight %s even if total could be 100', weight => {
  expect(checkArms([arm('control', weight), arm('variantA', 100 - weight)], 'flag').map(issue => issue.code)).toContain('weights-total')
})
test.each(['Original', 'Old hero'])('requires exactly one control even when two are supplied, with label %s', label => {
  const arms = [{ ...arm('control', 50), label }, arm('variantA', 50, 'control')]
  expect(checkArms(arms, 'flag')).toContainEqual({ code: 'control-count', message: 'Exactly one version must be the one visitors see today.' })
})
test('fixed vocabulary and block slots matching keys', () => {
  expect(checkArms([arm('unknown' as ArmKey, 100, 'control')], 'flag')).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'invalid-key', armIndex: 0, armKey: 'unknown' })]))
  expect(checkArms([{ ...arm('control', 100), slot: 'variantA' }], 'block').map(issue => issue.code)).toContain('slot-required')
})
test.each([
  ['control', 'variant'], ['control', 'holdout'],
  ['variantA', 'control'], ['variantA', 'holdout'],
  ['variantB', 'control'], ['variantB', 'holdout'],
  ['variantC', 'control'], ['variantC', 'holdout'],
  ['holdout', 'control'], ['holdout', 'variant'],
] as const)('key %s cannot have kind %s', (key, kind) => {
  expect(checkArms([arm(key, 100, kind)], 'flag').map(issue => issue.code)).toContain('invalid-key')
})
test('block holdout stores no slot', () => {
  expect(checkArms([...valid().slice(0, 2), { ...arm('holdout', 10), slot: 'control' }], 'block').map(issue => issue.code)).toContain('invalid-key')
  const result = addHoldout([arm('control', 50), arm('variantA', 50)])
  expect(result.at(-1)).not.toHaveProperty('slot')
  expect(checkArms(result, 'block')).toEqual([])
})
test.each(['flag', 'page', 'code'] as const)('%s does not require slots', kind => {
  expect(checkArms([{ ...arm('control', 100), slot: undefined }], kind)).toEqual([])
})
test('zero weights are allowed', () => expect(checkArms([arm('control', 100), arm('variantA', 0)], 'block')).toEqual([]))
test('50/50 becomes 45/45/10 without mutating the input', () => {
  const arms = [arm('control', 50), arm('variantA', 50)]
  const before = structuredClone(arms)
  const result = addHoldout(arms)
  expect(result.map(arm => arm.weight)).toEqual([45, 45, 10])
  expect(arms).toEqual(before)
  expect(checkArms(result, 'block')).toEqual([])
})
test('largest remainder on 34/33/33', () => {
  const result = addHoldout([arm('control', 34), arm('variantA', 33), arm('variantB', 33)])
  expect(result.map(arm => arm.weight)).toEqual([30, 30, 30, 10])
  expect(result.every(arm => Number.isInteger(arm.weight))).toBe(true)
  expect(result.reduce((sum, arm) => sum + arm.weight, 0)).toBe(100)
})
test('control wins a rounding tie even if not first', () => {
  expect(addHoldout([arm('variantA', 25), arm('variantB', 25), arm('variantC', 25), arm('control', 25)]).map(arm => arm.weight)).toEqual([23, 22, 22, 23, 10])
})
test('three variants use exact integer remainders across unequal integer parts', () => {
  const result = addHoldout([arm('control', 13), arm('variantA', 3), arm('variantB', 43), arm('variantC', 41)])
  expect(result.map(arm => arm.weight)).toEqual([12, 3, 38, 37, 10])
  expect(checkArms(result, 'block')).toEqual([])
})
test('existing holdout is a no-op', () => {
  const arms = valid()
  expect(addHoldout(arms)).toBe(arms)
})

test('defaultArms is the single source of the create defaults', async () => {
  const { defaultArms } = await import('../../src/collections/experiments/armInvariants.js')
  expect(defaultArms('block')).toEqual([
    { key: 'control', kind: 'control', label: 'Original', weight: 50, slot: 'control' },
    { key: 'variantA', kind: 'variant', label: 'Variant A', weight: 50, slot: 'variantA' },
  ])
  expect(defaultArms('flag').every(arm => !('slot' in arm))).toBe(true)
})
test('issue messages use user language (no "arm")', async () => {
  const { checkArms } = await import('../../src/collections/experiments/armInvariants.js')
  const broken = [
    { key: 'variantA', kind: 'control', label: 'x', weight: 30, slot: 'nope' },
    { key: 'variantA', kind: 'variant', label: 'y', weight: 30 },
    { key: 'holdout', kind: 'holdout', label: 'h', weight: 10, slot: 'control' },
    { key: 'control', kind: 'control', label: 'z', weight: 10 },
    { key: 'holdout', kind: 'holdout', label: 'h2', weight: 10 },
  ] as never
  const messages = checkArms(broken, 'block').map(issue => issue.message)
  expect(messages.length).toBeGreaterThan(3)
  for (const message of messages) expect(message).not.toMatch(/\barms?\b/i)
})
