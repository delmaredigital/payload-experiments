import { expect, test } from 'vitest'
import { assign } from '../../src/runtime/assign.js'
import { cohortKeysToResolve } from '../../src/runtime/eligibility.js'
import { experiment, manifest } from '../rsc/helpers.js'

const now = new Date('2026-12-04T12:00:00Z')
const unit = { visitorId: 'visitor' }
const cohort = (include = true, key = 'one') => ({ key, include, sourceClosedAt: null })

test.each([
  [true, true, true], [true, false, false], [false, true, false], [false, false, true],
])('include=%s and member=%s gives eligibility=%s', (include, member, eligible) => {
  const m = manifest([experiment({ cohorts: [cohort(include)] })])
  const a = assign(m, unit, {}, { now, cohorts: new Map([['one', member]]) })
  expect(a.bySlug.hero).toMatchObject({ arm: eligible ? 'variantA' : 'control', exposable: eligible })
})

test.each([true, false])('an unknown cohort fails closed for include=%s even on a decided test', include => {
  const m = manifest([experiment({ cohorts: [cohort(include)], status: 'decided', winnerArm: 'variantA' })])
  expect(assign(m, unit, {}, { now }).bySlug.hero).toMatchObject({ arm: 'control', exposable: false, source: 'fallback' })
})

test('attribute targeting and every cohort rule must pass', () => {
  const m = manifest([experiment({ cohorts: [cohort(), cohort(false, 'two')],
    targeting: [{ attribute: 'loggedIn', op: 'eq', type: 'boolean', value: true }] })])
  const cohorts = new Map([['one', true], ['two', false]])
  expect(assign(m, unit, { loggedIn: true }, { now, cohorts }).bySlug.hero?.arm).toBe('variantA')
  expect(assign(m, unit, { loggedIn: false }, { now, cohorts }).bySlug.hero?.arm).toBe('control')
  cohorts.set('two', true)
  expect(assign(m, unit, { loggedIn: true }, { now, cohorts }).bySlug.hero?.arm).toBe('control')
})

test('collects sorted unique keys only for active entries with a resolved unit and matching attributes', () => {
  const m = manifest([
    experiment({ cohorts: [cohort(true, 'z'), cohort()] }),
    experiment({ cohorts: [cohort()], status: 'decided', winnerArm: 'variantA' }),
    experiment({ cohorts: [cohort(true, 'inactive')], active: { from: '2026-12-05T00:00:00Z', tz: 'UTC', windows: [] } }),
    experiment({ cohorts: [cohort(true, 'missing-user')], unitType: 'user' }),
    experiment({ cohorts: [cohort(true, 'deferred')], targeting: [{ attribute: 'loggedIn', op: 'eq', type: 'boolean', value: false }] }),
    experiment({ cohorts: [cohort(true, 'wrong-path')], targeting: [{ attribute: 'path', op: 'eq', type: 'string', value: '/other' }] }),
  ])
  expect(cohortKeysToResolve(m, unit, { loggedIn: true, path: '/' }, { now })).toEqual(['one', 'z'])
  expect(cohortKeysToResolve(m, { ...unit, sessionUnknown: true }, { loggedIn: false, path: '/' }, { now })).toEqual([])
  expect(cohortKeysToResolve(manifest(), unit, {}, { now })).toEqual([])
  expect(cohortKeysToResolve(m, {}, {}, { now })).toEqual([])
})
