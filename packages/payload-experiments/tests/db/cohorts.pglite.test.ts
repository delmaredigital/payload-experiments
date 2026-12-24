import type { Payload } from 'payload'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { cohortExposureQuery } from '../../src/cohorts/build.js'
import { cohortIdentitySet } from '../../src/db/cohortMembership.js'
import { readCohort, replaceExposureCohort, replaceGoalCohort, sweepableCohortKeys, sweepCohortKey, writeCohort } from '../../src/db/cohorts.js'
import { insertEvents, type EventRow } from '../../src/db/events.js'
import { pooledExecutor } from '../../src/db/executor.js'
import { insertIdentity } from '../../src/db/identities.js'
import { phaseExposureRows } from '../../src/db/results.js'
import type { ResultsPhase } from '../../src/db/snapshots.js'
import { firstExposures } from '../../src/results/aggregate.js'
import type { FrozenCohortRule } from '../../src/cohorts/rule.js'
import { createPgliteDb } from '../_helpers/pglite.js'
import { xp_experiments, xp_phases } from '../_fixtures/generated-schema.js'

let fixture: Awaited<ReturnType<typeof createPgliteDb>>
beforeAll(async () => { fixture = await createPgliteDb() }, 60_000)
afterAll(async () => { await fixture?.close() })
const executor = (drizzle = fixture.db) => pooledExecutor({ db: { drizzle } } as unknown as Payload)
const epoch = new Date('2026-12-01T00:00:00Z')
const at = (hours: number) => new Date(+epoch + hours * 3600_000)
const rule = (key: string, experiment: number): FrozenCohortRule =>
  ({ kind: 'cohort', key, experiment: String(experiment), phase: 1, arms: ['variantA'], include: true })

async function experiment(slug: string, unitType: 'visitor' | 'user' = 'visitor') {
  const [doc] = await fixture.db.insert(xp_experiments).values({ name: slug, slug, unitType, kind: 'code', status: 'running', phase: 1, exposurePolicy: 'manual' }).returning()
  return doc!.id
}

test.each(['visitor', 'user'] as const)('exposure membership matches first exposure aggregation and stores only %s source units', async unitType => {
  const exec = executor()
  const id = await experiment(`source-${unitType}`, unitType)
  const rows: Array<Pick<EventRow, 'unitId' | 'arm' | 'ts'>> = [
    { unitId: 'before-start', arm: 'variantA', ts: at(0).toISOString() },
    { unitId: `${unitType}-eligible`, arm: 'variantA', ts: at(1).toISOString() },
    { unitId: `${unitType}-eligible`, arm: 'control', ts: at(3).toISOString() },
    { unitId: 'multi-arm', arm: 'variantA', ts: at(1).toISOString() },
    { unitId: 'multi-arm', arm: 'control', ts: at(2).toISOString() },
    { unitId: 'off-schedule', arm: 'variantA', ts: at(4).toISOString() },
    { unitId: 'after-end', arm: 'variantA', ts: at(5).toISOString() },
  ]
  await insertEvents(exec, rows.map((row, index) => ({ ...row, type: 'exposure', experimentId: id, phase: 1,
    unitType, userId: `linked-${index}`, dedupeKey: `${unitType}-exposure-${index}` })))
  const phase: ResultsPhase = {
    experiment: id, phase: 1, phaseKind: 'test', seed: 'source|', startedAt: at(1).toISOString(),
    arms: [], allocation: 100, metricDefinitions: [],
    analysis: { method: 'sequential', cuped: 'off', plannedDurationDays: 7, minExposuresPerArm: 200 },
    schedule: { endAt: at(5).toISOString(), timeZone: 'UTC', windows: [{ days: ['tue'], from: '01:00', to: '04:00' }] },
    pauses: [{ from: at(3).toISOString(), to: at(4).toISOString() }],
  }
  const expected = firstExposures(await phaseExposureRows(exec, {
    experimentId: id, phase: phase.phase, startedAt: phase.startedAt, endedAt: at(5), schedule: phase.schedule, pauses: phase.pauses,
  }), { endedAt: at(5) }).units
  const key = `membership-${unitType}`
  expect(await replaceExposureCohort(exec, key, at(10), cohortExposureQuery(phase, at(10)), ['variantA'])).toBe(1)
  expect((await exec.query<{ unit_id: string }>('SELECT unit_id FROM xp_cohort_members WHERE cohort_key = $1', [key])).rows.map(row => row.unit_id))
    .toEqual([...expected].filter(([, unit]) => unit.arm === 'variantA').map(([id]) => id))
}, 60_000)

test('identity matching uses the live set and any current row wins for both rule directions', async () => {
  const exec = executor()
  await insertIdentity(exec, { anonymousId: 'first-browser', userId: 'signed-in', verified: false })
  await insertIdentity(exec, { anonymousId: 'second-browser', userId: 'signed-in', verified: false })
  await exec.query(`INSERT INTO xp_cohort_members (cohort_key, unit_id, built_at, entered_at)
    VALUES ('identities', 'first-browser', now(), now()), ('user-rule', 'signed-in', now(), now()), ('unlinked', 'new-visitor', now(), now())`)
  const match = async (key: string, visitor: string | null, user: string | null, include: boolean) => {
    const { rows } = await exec.query<{ eligible: boolean }>(`WITH ${cohortIdentitySet(exec, '$1', '$2')}
      SELECT EXISTS (SELECT 1 FROM ids JOIN xp_cohort_members m ON m.unit_id = ids.id WHERE cohort_key = $3 AND exited_at IS NULL) = $4 AS eligible`,
    [visitor, user, key, include])
    return rows[0]!.eligible
  }
  expect(await match('identities', 'second-browser', null, true)).toBe(true)
  expect(await match('identities', 'second-browser', null, false)).toBe(false)
  expect(await match('user-rule', null, 'signed-in', true)).toBe(true)
  expect(await match('unlinked', 'new-visitor', null, true)).toBe(true)
  expect(await match('identities', 'new-visitor', null, true)).toBe(false)
}, 60_000)

test('refresh preserves history, and sweep rechecks reference, age and source retention', async () => {
  const exec = executor()
  const source = await experiment('membership-refresh')
  const target = await experiment('membership-using')
  const staleSource = await experiment('membership-past-retention')
  await fixture.db.insert(xp_phases).values([
    { experiment: source, phase: 1, phaseKind: 'test', seed: 'seed|', startedAt: epoch.toISOString() },
    { experiment: staleSource, phase: 1, phaseKind: 'test', seed: 'seed|', startedAt: at(-50).toISOString(), endedAt: at(-40).toISOString() },
    { experiment: target, phase: 1, phaseKind: 'test', seed: 'seed|', startedAt: epoch.toISOString(),
      targeting: [rule('referenced', source), rule('over-retention', staleSource)] },
  ])
  await writeCohort(exec, rule('referenced', source), { now: at(1), members: 1, closed: false })
  await writeCohort(exec, rule('recent', source), { now: at(40), members: 0, closed: true })
  await writeCohort(exec, rule('unreferenced', source), { now: at(1), members: 0, closed: true })
  await writeCohort(exec, rule('over-retention', staleSource), { now: at(40), members: 0, closed: true })
  await fixture.db.transaction(async tx => {
    const timed = pooledExecutor({ db: { drizzle: tx } } as unknown as Payload)
    await replaceGoalCohort(timed, 'referenced', at(1), ['returning', 'gone'])
    await replaceGoalCohort(timed, 'referenced', at(2), [])
    expect((await timed.query('SELECT exited_at FROM xp_cohort_members WHERE cohort_key = $1 ORDER BY unit_id', ['referenced'])).rows)
      .toEqual([{ exited_at: at(2).toISOString() }, { exited_at: at(2).toISOString() }])
    await replaceGoalCohort(timed, 'referenced', at(3), ['returning'])
    expect((await timed.query('SELECT unit_id, entered_at, exited_at FROM xp_cohort_members WHERE cohort_key = $1 ORDER BY unit_id', ['referenced'])).rows)
      .toEqual([{ unit_id: 'gone', entered_at: at(1).toISOString(), exited_at: at(2).toISOString() },
        { unit_id: 'returning', entered_at: at(3).toISOString(), exited_at: null }])
    await replaceGoalCohort(timed, 'over-retention', at(40), ['retired'])
  })
  expect(await sweepableCohortKeys(exec, at(24), at(-24))).toEqual(['unreferenced', 'over-retention'])
  await fixture.db.transaction(async tx => {
    const timed = pooledExecutor({ db: { drizzle: tx } } as unknown as Payload)
    for (const key of ['referenced', 'recent', 'unreferenced', 'over-retention']) await sweepCohortKey(timed, key, at(24), at(-24))
  })
  expect(await readCohort(exec, 'referenced')).toBeDefined()
  expect(await readCohort(exec, 'recent')).toBeDefined()
  expect(await readCohort(exec, 'unreferenced')).toBeUndefined()
  expect(await readCohort(exec, 'over-retention')).toBeUndefined()
  expect((await exec.query("SELECT 1 FROM xp_cohort_members WHERE cohort_key = 'over-retention'")).rows).toEqual([])
}, 60_000)
