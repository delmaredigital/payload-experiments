import { createLocalReq } from '../src/payloadCompat.js'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { defaultArms } from '../src/collections/experiments/armInvariants.js'
import { writePhaseRecord } from '../src/transitions/phaseRecord.js'
import { start } from '../src/transitions/start.js'
import { preflightData } from '../src/transitions/preflightData.js'
import { blockingSteps } from '../src/testSurface/surface/readiness/readiness.model.js'
import { sampleOptions } from '../tests/collections/fixtures.js'
import { createIntegrationHarness } from './harness.js'

// Train only: serial and UUID Postgres adapters.
let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
beforeAll(async () => { harness = await createIntegrationHarness() }, 60_000)
afterAll(async () => { await harness?.teardown() })

test.each([
  ['page', 'running', 'page'],
  ['flag', 'running', 'setting'],
  ['code', 'paused', 'traffic group'],
] as const)('Start checks a %s against the outer range of a %s reservation', async (kind, status, place) => {
  const { payload } = harness
  const options = sampleOptions()
  options.flagPoints![0]!.placements = async () => [{ arm: 'control', ok: true }, { arm: 'variantA', ok: true }]
  const metric = await payload.create({ collection: 'xp-metrics', overrideAccess: true,
    data: { name: kind, slug: kind, source: 'binomial', direction: 'increase', attributionWindowHours: 168 } })
  const layer = kind === 'code' ? await payload.create({ collection: 'xp-layers', overrideAccess: true,
    data: { name: 'Shared traffic', slug: 'shared-traffic', unitType: 'visitor' } }) : undefined
  const arms = defaultArms(kind).map((arm, index) => kind === 'page'
    ? { ...arm, pageTarget: index ? '/holiday/variant' : '/holiday' } : arm)
  const now = Date.now(), day = 86_400_000
  const at = (days: number) => new Date(now + days * day).toISOString()
  const from = at(7), to = at(21)
  const timeZone = 'UTC'
  const draft = (name: string, endAt: string, startAt?: string) => payload.create({
    collection: 'xp-experiments', overrideAccess: true,
    data: {
      name, slug: `${kind}-${name}`, kind, unitType: 'visitor', exposurePolicy: kind === 'page' ? 'pageview' : 'manual',
      arms, allocation: 100, metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
      ...(kind === 'flag' ? { flagPoint: 'cta' } : {}), ...(layer ? { layer: layer.id } : {}),
      schedule: { startAt, endAt, timeZone, windows: [{ days: ['mon'], from: '09:00', to: '10:00' }] },
    },
  })
  const holiday = await draft('holiday', to, from)
  const req = await createLocalReq({ context: { xpTransition: true } }, payload)
  const layerSlices = layer ? Array.from({ length: 100 }, (_, i) => i) : []
  // Seed the future phase directly. The public future Start path lands in Task 3.
  await payload.update({ collection: 'xp-experiments', req, overrideAccess: true, id: holiday.id,
    data: { status, phase: 1, seed: 'holiday|', startedAt: from, claimFrom: from, claimTo: to, layerSlices } })
  await writePhaseRecord(req, {
    experiment: holiday.id, phase: 1, phaseKind: 'test', seed: 'holiday|', startedAt: from, arms, allocation: 100,
    allocationChanges: [], targeting: [], analysis: { sequentialTuningParameter: 5000, layerSlices },
    schedule: { startAt: from, endAt: to, timeZone, windows: [{ days: ['sat'], from: '09:00', to: '10:00' }] },
  })

  const overlap = await draft('overlap', at(8))
  const preflight = await preflightData(await createLocalReq({}, payload), { experimentId: overlap.id, options }, { now: new Date(now) })
  expect(blockingSteps(preflight, { arms, unitType: 'visitor' }).map(step => step.sentence)).toContainEqual(
    expect.stringMatching(new RegExp(`^${holiday.name} uses this ${place} from `)),
  )
  await expect(start(await createLocalReq({}, payload), { experimentId: overlap.id, options })).rejects.toMatchObject({
    code: 'occupied-in-range', status: 409,
    detail: { otherTestId: holiday.id, otherTestName: holiday.name, from, to, place },
    message: expect.stringContaining(`${holiday.name} uses this ${place} from `),
  })
  expect((await payload.findByID({ collection: 'xp-experiments', id: overlap.id, overrideAccess: true })).status).toBe('draft')

  const before = await draft('before', from)
  const result = await start(await createLocalReq({}, payload), { experimentId: before.id, options })
  expect(result.doc).toMatchObject({ status: 'running', claimTo: from, layerSlices })
})
