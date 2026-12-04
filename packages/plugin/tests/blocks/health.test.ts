import { expect, test } from 'vitest'
import { canonicalHealth, cohortNoExposures, mergePageHealth } from '../../src/results/health.js'
import { healthDot } from '../../src/admin/surface/home.model.js'
import { dataQuality } from '../../src/testSurface/results/results.model.js'
import { makeSnapshot } from '../admin/results/fixtures.js'
import { validateSnapshot } from '../../src/results/snapshot.js'

test('page refresh merges goal health and canonical keys detect a different asymmetric goal', () => {
  const goal = { code: 'goal-in-some-versions' as const, metricId: 'a', name: 'Clicked' }
  const page = { code: 'version-page-unchecked' as const, path: '/' }
  const snapshot = makeSnapshot({ health: [goal, page] })
  expect(() => validateSnapshot(snapshot)).not.toThrow()
  expect(healthDot({ id: 1, name: 'Test', status: 'running', kind: 'block', unitType: 'visitor' }, { health: [goal], exposures: 0, days: 0, verdict: null })).toBe('amber')
  expect(dataQuality(snapshot).map(row => row.id)).toEqual(expect.arrayContaining(['goal-in-some-versions:a', 'version-page-unchecked:/']))
  expect(mergePageHealth([goal, { code: 'version-page-unavailable', path: '/old' }], [page])).toEqual([goal, page])
  expect(canonicalHealth({ health: [goal, page] })).toBe(canonicalHealth({ health: [page, goal] }))
  expect(canonicalHealth({ health: [goal] })).not.toBe(canonicalHealth({ health: [{ ...goal, metricId: 'b' }] }))
})

test('cohort health requires an hour of active time and clears when there is an exposure', () => {
  const from = '2026-12-04T09:00:00Z'
  const round = {
    startedAt: from,
    schedule: { timeZone: 'UTC', windows: [{ days: ['fri' as const], from: '10:00', to: '12:00' }] },
    pauses: [{ from: '2026-12-04T10:00:00Z', to: '2026-12-04T10:30:00Z', kind: 'manual' as const }],
    targeting: [{ kind: 'cohort' as const, key: 'key', experiment: '7', phase: 1, arms: ['variantA' as const], include: true }],
  }
  const at = (time: string) => new Date(`2026-12-04T${time}Z`)
  expect(cohortNoExposures(round, 'running', at('08:59:00'), 0)).toBeUndefined()
  expect(cohortNoExposures(round, 'running', at('11:29:59'), 0)).toBeUndefined()
  expect(cohortNoExposures(round, 'running', at('11:30:00'), 0)).toEqual({ code: 'cohort-no-exposures' })
  expect(cohortNoExposures(round, 'running', at('11:30:00'), 1)).toBeUndefined()
  expect(cohortNoExposures(round, 'decided', at('11:30:00'), 0)).toBeUndefined()
  expect(cohortNoExposures({ ...round, targeting: [] }, 'running', at('11:30:00'), 0)).toBeUndefined()
})
