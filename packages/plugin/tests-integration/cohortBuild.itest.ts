import { createLocalReq } from '../src/payloadCompat.js'
import { expect, test, vi } from 'vitest'
import { refreshCohorts } from '../src/cohorts/maintenance.js'
import { cohortKey } from '../src/cohorts/key.js'
import { cohortIdentitySet } from '../src/db/cohortMembership.js'
import * as cohortsDb from '../src/db/cohorts.js'
import { insertEvents, type EventRow } from '../src/db/events.js'
import { pooledExecutor } from '../src/db/executor.js'
import { insertIdentity } from '../src/db/identities.js'
import { defaultArms } from '../src/collections/experiments/armInvariants.js'
import { xpOptionsFromReq } from '../src/options/fromReq.js'
import { eraseUser } from '../src/server/eraseUser.js'
import { start } from '../src/transitions/start.js'
import { createIntegrationHarness } from './harness.js'
import type { DocId } from '../src/types/contracts.js'

test('cohort Start builds exposures and credited goals, refreshes exits and rolls back all builds on a timeout', async () => {
  const harness = await createIntegrationHarness()
  try {
    const { payload } = harness
    const exec = pooledExecutor(payload)
    const user = await payload.create({ collection: 'users', overrideAccess: true,
      data: { email: 'cohort-manager@example.test', password: 'cohort-integration-only' } })
    const request = () => createLocalReq({ user: { ...user, collection: 'users' } }, payload)
    const options = xpOptionsFromReq(await request())
    options.cohorts = { proxyLookup: true }
    const metric = await payload.create({ collection: 'xp-metrics', overrideAccess: true,
      data: { name: 'Earlier goal', slug: 'earlier-goal', source: 'binomial', direction: 'increase' } })
    const draft = (slug: string, targeting: Array<Record<string, unknown>> = []) =>
      payload.create({ collection: 'xp-experiments', overrideAccess: true, data: { slug, name: slug, kind: 'code', unitType: 'visitor',
        exposurePolicy: 'manual', arms: defaultArms('code'), analysis: { plannedDurationDays: 14, reachPerDay: 100 },
        metrics: { primary: metric.id }, targeting } })
    const launch = async (experimentId: DocId) => start(await request(), { experimentId, options })
    const source = await draft('cohort-source')
    const sourceStart = await launch(source.id)
    const ts = sourceStart.doc.startedAt as string
    const base: EventRow = { type: 'exposure', experimentId: source.id, phase: 1, arm: 'variantA',
      unitType: 'visitor', unitId: 'browser-1', ts, dedupeKey: 'cohort-source-1' }
    await insertEvents(exec, [base, { ...base, unitId: 'browser-2', dedupeKey: 'cohort-source-2' }])
    await insertIdentity(exec, { anonymousId: 'browser-1', userId: 'account', verified: false })
    await insertIdentity(exec, { anonymousId: 'browser-3', userId: 'account', verified: false })
    options.metricSources!.find(source => source.id === 'binomial')!.query = async () => [{ unitId: 'account', value: 1, ts: new Date(ts) }]
    const audience = { kind: 'cohort', sourceExperiment: source.id, arms: ['variantA'], include: true }
    const goal = { ...audience, goalMetric: metric.id, goalCompleted: 'completed' }
    const criteria = { kind: 'cohort', experiment: String(source.id), phase: 1, arms: ['variantA'], include: true } as const
    const key = cohortKey({ ...criteria, arms: [...criteria.arms] })
    const goalKey = cohortKey({ ...criteria, arms: [...criteria.arms], goal: { metricId: metric.id, completed: true } })

    // Run Build now through its manage-gated route and reuse its ready goal at Start.
    const goalDraft = await draft('cohort-goal', [goal])
    const route = payload.config.endpoints.find(row => row.path === '/xp/experiments/:id/build-cohorts')!
    const req = await request()
    req.routeParams = { id: String(goalDraft.id) }
    const response = await route.handler(req)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ cohorts: [{ key: goalKey, members: 1 }] })
    await launch(goalDraft.id)
    await launch((await draft('cohort-exposure', [audience])).id)
    expect(await cohortsDb.readCohort(exec, key)).toMatchObject({ members: 2, closed: false })
    expect(await cohortsDb.readCohort(exec, goalKey)).toMatchObject({ members: 1, closed: false })
    const members = `"${harness.schemaName}".xp_cohort_members`
    const { rows } = await exec.query<{ unit_id: string }>(`WITH ${cohortIdentitySet(exec, '$1', '$2')}
      SELECT unit_id FROM ${members} WHERE cohort_key = $3 AND unit_id IN (SELECT id FROM ids) AND exited_at IS NULL`,
    ['browser-3', null, goalKey])
    expect(rows).toEqual([{ unit_id: 'browser-1' }])

    await insertEvents(exec, [{ ...base, arm: 'control', unitId: 'browser-2', dedupeKey: 'cohort-cross-arm' }])
    await refreshCohorts(payload, { budgetMs: 10_000, now: new Date() })
    expect(await cohortsDb.readCohort(exec, key)).toMatchObject({ members: 1 })
    expect((await exec.query(`SELECT exited_at FROM ${members} WHERE cohort_key = $1 AND unit_id = 'browser-2'`, [key])).rows)
      .toEqual([{ exited_at: expect.any(String) }])

    const control = { ...audience, arms: ['control'] }
    const both = { ...audience, arms: ['control', 'variantA'] }
    const timeout = await draft('cohort-timeout', [control, both])
    const newKeys = [cohortKey({ ...criteria, arms: ['control'] }), cohortKey({ ...criteria, arms: ['control', 'variantA'] })].sort()
    const write = cohortsDb.writeCohort
    const failSecond = vi.spyOn(cohortsDb, 'writeCohort')
      .mockImplementationOnce(write)
      .mockRejectedValueOnce(Object.assign(new Error('statement cancelled'), { code: '57014' }))
    try {
      await expect(launch(timeout.id)).rejects.toMatchObject({ code: 'cohort-build-timeout', detail: { cohortKeys: newKeys } })
    } finally { failSecond.mockRestore() }
    for (const rolledBack of newKeys) {
      expect(await cohortsDb.readCohort(exec, rolledBack)).toBeUndefined()
      expect((await exec.query(`SELECT 1 FROM ${members} WHERE cohort_key = $1`, [rolledBack])).rows).toEqual([])
    }
    expect(await payload.findByID({ collection: 'xp-experiments', id: timeout.id, overrideAccess: true })).toMatchObject({ status: 'draft', phase: 0 })
    expect(await eraseUser(payload, { userId: 'account' })).toMatchObject({ cohortMembers: 2, identities: 2 })
    expect((await exec.query(`SELECT 1 FROM ${members} WHERE unit_id = 'browser-1'`)).rows).toEqual([])
  } finally {
    await harness.teardown()
  }
}, 60_000)
