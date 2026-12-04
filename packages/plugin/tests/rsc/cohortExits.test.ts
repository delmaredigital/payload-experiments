import type { Payload } from 'payload'
import { expect, test, vi } from 'vitest'
import type { FrozenCohortRule } from '../../src/cohorts/rule.js'
import { pooledExecutor } from '../../src/db/executor.js'
import { insertEvents } from '../../src/db/events.js'
import { insertIdentity } from '../../src/db/identities.js'
import { runResults } from '../../src/server/runResults.js'
import { defaultArms } from '../../src/collections/experiments/armInvariants.js'
import { createPgliteDb } from '../_helpers/pglite.js'
import { sampleOptions } from '../collections/fixtures.js'
import { fakeReq } from '../_fakes/req.js'
import { fakePayload } from '../_fakes/payload.js'
import { xp_experiments, xp_phases, xp_results_snapshots } from '../_fixtures/generated-schema.js'

vi.mock('../../src/payloadCompat.js', async original => ({ ...await original<object>(),
  createLocalReq: async (_options: unknown, payload: Payload) => fakeReq({ payload }),
}))

vi.mock('../../src/db/snapshots.js', async original => ({ ...await original<object>(),
  resultsExecutor: (payload: Payload) => pooledExecutor(payload),
}))

test('results count distinct exposures that lost cohort eligibility through any rule and retain them in the denominator', async () => {
  const database = await createPgliteDb()
  const payload = fakePayload({ config: { custom: { xp: sampleOptions() } }, overrides: { db: { drizzle: database.db } } })
  const exec = pooledExecutor(payload)
  const now = new Date()
  const start = new Date(+now - 86_400_000)
  const first = new Date(+start + 1000)
  const transition = new Date(+first + 1000)
  const include: FrozenCohortRule = { kind: 'cohort', experiment: '7', phase: 1, key: 'in', arms: ['variantA'], include: true }
  try {
    const [doc] = await database.db.insert(xp_experiments).values({ slug: 'cohort-target', name: 'Target', unitType: 'visitor',
      kind: 'code', phase: 1, status: 'running', exposurePolicy: 'manual' }).returning()
    const id = doc!.id
    await database.db.insert(xp_phases).values({ experiment: id, phase: 1, phaseKind: 'test', startedAt: start.toISOString(),
      seed: 'target|', arms: defaultArms('code'), allocation: 100, targeting: [include, { ...include, key: 'out', include: false }],
      metricDefinitions: [{ metricId: 1, name: 'Signup', kind: 'binomial', role: 'primary', source: 'events:signup',
        direction: 'increase', attributionWindowHours: 24, minSampleSize: 100 }],
      analysis: { method: 'sequential', cuped: 'off', plannedDurationDays: 14, minExposuresPerArm: 100 },
    })
    const ids = ['both', 'still-eligible', 'exclude', 'previous-event']
    await insertEvents(exec, ids.map((unitId, i) => ({ type: 'exposure', experimentId: id, phase: 1,
      arm: i % 2 ? 'control' : 'variantA', unitId, unitType: 'visitor', ts: first.toISOString(), dedupeKey: `cohort-${i}` })))
    await insertIdentity(exec, { anonymousId: 'both', userId: 'linked-both', verified: false })
    await insertIdentity(exec, { anonymousId: 'still-eligible', userId: 'linked-eligible', verified: false })
    await exec.query(`INSERT INTO xp_cohort_members (cohort_key, unit_id, built_at, entered_at, exited_at) VALUES
      ('in', 'linked-both', $1, $2, $1), ('out', 'linked-both', $1, $1, NULL),
      ('in', 'still-eligible', $1, $2, $1), ('in', 'linked-eligible', $1, $2, NULL),
      ('out', 'exclude', $1, $1, NULL), ('out', 'previous-event', $1, $2, NULL),
      ('in', 'previous-event', $1, $2, $2)`, [transition.toISOString(), start.toISOString()])
    const summary = await runResults(payload, { experimentId: id, sweep: false })
    expect(summary, JSON.stringify(payload.logs)).toMatchObject({ ran: 1, failed: 0 })
    const [snapshot] = await database.db.select().from(xp_results_snapshots)
    expect(snapshot?.snapshot).toMatchObject({ exposures: { total: 4, cohortExits: 2 } })
  } finally {
    await database.close()
  }
}, 60_000)
