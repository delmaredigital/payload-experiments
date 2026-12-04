import { expect, test, vi } from 'vitest'
import { buildCohort } from '../../src/cohorts/build.js'
import type { CohortSource } from '../../src/db/cohorts.js'
import type { Executor } from '../../src/db/executor.js'
import type { FrozenCohortRule } from '../../src/cohorts/rule.js'
import { defaultArms } from '../../src/collections/experiments/armInvariants.js'
import { sampleOptions } from '../collections/fixtures.js'

const startedAt = '2026-10-01T00:00:00Z', endedAt = '2026-10-01T03:00:00Z'
const now = new Date('2026-10-03T00:00:00Z')
const rule: FrozenCohortRule = { kind: 'cohort', key: 'key', experiment: '1', phase: 2, arms: ['variantA'], include: true }
const source: CohortSource = { unitType: 'visitor', phase: {
  experiment: 1, phase: 2, phaseKind: 'test', startedAt, endedAt, seed: 'source|',
  allocation: 100, arms: defaultArms('code'),
  analysis: { attributionWindowHours: 1, method: 'sequential', cuped: 'auto', plannedDurationDays: 14, minExposuresPerArm: 200 },
  metricDefinitions: [{ metricId: 2, name: 'Signup', source: 'binomial', keyedBy: 'user', kind: 'binomial', role: 'primary',
    direction: 'increase', attributionWindowHours: 24, minSampleSize: 100 }],
} }

test.each([[true, ['visitor-credit']], [false, ['window-late', 'round-late', 'other-device']]] as const)(
  'goal completion %s uses the source’s credited outcomes and half-open windows', async (completed, desired) => {
    const options = sampleOptions()
    const host = vi.fn(async () => [
      { unitId: 'credited-user', value: 1, ts: new Date('2026-10-01T00:30:00Z') },
      { unitId: 'outside-window', value: 1, ts: new Date('2026-10-01T01:00:00Z') },
      { unitId: 'outside-round', value: 1, ts: new Date(endedAt) },
    ])
    options.metricSources![0]!.query = host
    options.metricSources![0]!.covariate = vi.fn(async () => [])
    const readExec: Executor = { async query<R>(sql: string) {
      const rows = sql.includes('HAVING count') ? [
        { unitId: 'visitor-credit', arm: 'variantA', firstTs: startedAt },
        { unitId: 'window-late', arm: 'variantA', firstTs: startedAt },
        { unitId: 'round-late', arm: 'variantA', firstTs: '2026-10-01T02:55:00Z' },
        { unitId: 'other-device', arm: 'variantA', firstTs: '2026-10-01T00:10:00Z' },
      ] : [
        { anonymousId: 'visitor-credit', userId: 'credited-user', linkedAt: startedAt },
        { anonymousId: 'window-late', userId: 'outside-window', linkedAt: startedAt },
        { anonymousId: 'round-late', userId: 'outside-round', linkedAt: startedAt },
        { anonymousId: 'other-device', userId: 'credited-user', linkedAt: startedAt },
      ]
      return { rows: rows as R[], rowCount: rows.length }
    } }
    const writes: unknown[][] = []
    const exec: Executor = { async query<R>(sql: string, params: unknown[] = []) {
      const rows = sql.includes('current_setting') ? [{ timeout: '4s' }] : sql.includes('count(*)') ? [{ member_count: desired.length }] : []
      if (sql.startsWith('INSERT INTO pg_temp')) writes.push(params)
      return { rows: rows as R[], rowCount: rows.length }
    } }
    expect(await buildCohort(exec, { ...rule, goal: { metricId: '2', completed } }, { budgetMs: 1000, now, options, readExec, source }))
      .toEqual({ members: desired.length })
    expect(writes).toEqual([[desired]])
    expect(host).toHaveBeenCalledWith({ from: new Date(startedAt), to: new Date(endedAt), unitIds: ['credited-user', 'outside-window', 'outside-round'] })
    expect(options.metricSources![0]!.covariate).not.toHaveBeenCalled()
  })

test('exhausted build budget has a conflict code and never writes', async () => {
  const exec = { query: vi.fn() }
  await expect(buildCohort(exec, rule, { budgetMs: 0, now, options: sampleOptions(), readExec: exec, source }))
    .rejects.toMatchObject({ code: 'cohort-build-timeout', status: 409, detail: { cohortKeys: ['key'] } })
  expect(exec.query).not.toHaveBeenCalled()
})
