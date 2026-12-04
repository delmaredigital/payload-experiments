import { createLocalReq } from '../src/payloadCompat.js'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import { pooledExecutor } from '../src/db/executor.js'
import { insertEvents } from '../src/db/events.js'
import { runResults } from '../src/server/runResults.js'
import { cancelSchedule } from '../src/transitions/cancelSchedule.js'
import { pauseExperiment } from '../src/transitions/pause.js'
import { readPhaseRecord } from '../src/transitions/phaseRecord.js'
import { rescheduleExperiment } from '../src/transitions/reschedule.js'
import { resumeExperiment } from '../src/transitions/resume.js'
import { start } from '../src/transitions/start.js'
import { stop } from '../src/transitions/stop.js'
import type { ResolvedOptions } from '../src/types/contracts.js'
import type { Snapshot } from '../src/types/snapshot.js'
import { createIntegrationHarness } from './harness.js'

// Train only: run against both real Postgres ID types.
let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let actor: NonNullable<Awaited<ReturnType<typeof createLocalReq>>['user']>
const hour = 3_600_000
const at = (time: number) => new Date(time).toISOString()

beforeAll(async () => {
  harness = await createIntegrationHarness()
  const user = await harness.payload.create({ collection: 'users', overrideAccess: true,
    data: { email: 'manager@example.test', password: 'integration-test-password' } })
  actor = { ...user, collection: 'users' }
}, 60_000)
afterEach(() => vi.useRealTimers())
afterAll(async () => { await harness?.teardown() })

async function draft(slug: string, schedule: { startAt?: string; endAt?: string }, layer?: string | number) {
  const { payload } = harness
  const metric = await payload.create({ collection: 'xp-metrics', overrideAccess: true,
    data: { name: slug, slug, source: 'events:signup', direction: 'increase', attributionWindowHours: 168 } })
  const doc = await payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
    name: slug, slug, kind: 'code', unitType: 'visitor', exposurePolicy: 'manual', allocation: 100,
    ...(layer === undefined ? {} : { layer }), metrics: { primary: metric.id },
    analysis: { plannedDurationDays: 14, reachPerDay: 100, cuped: 'off' }, schedule: { ...schedule, timeZone: 'UTC' },
  } })
  const req = await createLocalReq({ user: actor }, payload)
  const options = payload.config.custom!.xp as ResolvedOptions
  const begin = () => start(req, { experimentId: doc.id, options })
  return { id: doc.id, req, begin }
}

test('Pause and Resume preserve the round, assignment seed, exposures and layer slices', async () => {
  const { payload } = harness
  const initial = Date.now()
  const layer = await payload.create({ collection: 'xp-layers', overrideAccess: true,
    data: { name: 'Pause traffic', slug: 'pause-traffic', unitType: 'visitor' } })
  const { id, req, begin } = await draft('pause-resume', { endAt: at(initial + 4 * hour) }, layer.id)
  const started = await begin()
  const phase = await readPhaseRecord(req, id, 1)
  await insertEvents(pooledExecutor(payload), [{
    type: 'exposure', experimentId: id, phase: 1, arm: 'control', unitId: 'pause-resume-visitor',
    unitType: 'visitor', ts: at(initial + 1000), dedupeKey: 'pause-resume-1',
  }])
  vi.setSystemTime(new Date(initial + hour))
  const paused = await pauseExperiment(req, id, { reason: 'Awaiting approval' })
  expect(paused).toMatchObject({ revision: started.revision + 1, doc: { status: 'paused', pausedAt: at(initial + hour), layerSlices: started.doc.layerSlices } })
  vi.setSystemTime(new Date(initial + 2 * hour))
  const resumed = await resumeExperiment(req, id)
  expect(resumed).toMatchObject({ revision: paused.revision + 1,
    doc: { status: 'running', phase: 1, seed: phase.seed, layerSlices: started.doc.layerSlices, pausedAt: null } })
  expect(await readPhaseRecord(req, id, 1)).toMatchObject({
    seed: phase.seed, pauses: [{ from: at(initial + hour), to: at(initial + 2 * hour), by: String(actor.id), reason: 'Awaiting approval' }],
  })
  expect(await runResults(payload, { experimentId: id, sweep: false })).toMatchObject({ ran: 1, failed: 0 })
  const { docs } = await payload.find({ collection: 'xp-results-snapshots', overrideAccess: true, where: { experiment: { equals: id } } })
  expect(docs[0]?.snapshot).toMatchObject({ exposures: { total: 1 } })
})

test('Cancel schedule frees its claim and restores a first-ever schedule to draft', async () => {
  const { payload } = harness
  const initial = Date.now()
  const layer = await payload.create({ collection: 'xp-layers', overrideAccess: true,
    data: { name: 'Scheduled traffic', slug: 'scheduled-traffic', unitType: 'visitor' } })
  const schedule = { startAt: at(initial + hour), endAt: at(initial + 2 * hour) }
  const first = await draft('cancel-schedule', schedule, layer.id)
  expect(await first.begin()).toMatchObject({ doc: { phase: 1, startedAt: schedule.startAt } })
  const next = await draft('replacement-schedule', schedule, layer.id)
  await expect(next.begin()).rejects.toMatchObject({ code: 'occupied-in-range' })
  expect(await cancelSchedule(first.req, first.id)).toMatchObject({ doc: { status: 'draft', phase: 0, seed: null, startedAt: null,
    stoppedAt: null, layerSlices: [], claimFrom: null, claimTo: null } })
  await expect(readPhaseRecord(first.req, first.id, 1)).rejects.toMatchObject({ code: 'not-found' })
  expect(await next.begin()).toMatchObject({ doc: { status: 'running', startedAt: schedule.startAt } })
  await cancelSchedule(next.req, next.id)
})

test('Canceling a scheduled restart restores the latest stopped round', async () => {
  const { payload } = harness
  const { id, req, begin } = await draft('cancel-restart', {})
  await begin()
  await stop(req, { experimentId: id })
  await begin()
  const stopped = await stop(req, { experimentId: id })
  const previous = await readPhaseRecord(req, id, 2)
  const startAt = at(Date.now() + hour)
  await payload.update({ collection: 'xp-experiments', overrideAccess: true, id,
    data: { schedule: { startAt, timeZone: 'UTC' } } })
  const scheduled = await begin()
  expect(scheduled.doc).toMatchObject({ status: 'running', phase: 3, startedAt: startAt })

  expect(await cancelSchedule(req, id, { phase: 3 })).toMatchObject({ doc: { status: 'stopped', phase: 2, seed: previous.seed,
    startedAt: previous.startedAt, stoppedAt: stopped.doc.stoppedAt, layerSlices: [], claimFrom: null, claimTo: null,
    pausedAt: null, pausedBy: null, pauseReason: null } })
  expect(await readPhaseRecord(req, id, 2)).toEqual(previous)
  await expect(readPhaseRecord(req, id, 3)).rejects.toMatchObject({ code: 'not-found' })
  const restarted = await begin()
  expect(restarted.doc).toMatchObject({ status: 'running', phase: 3, startedAt: startAt })
  expect(restarted.doc.seed).not.toBe(scheduled.doc.seed)
  expect(restarted.doc.seed).not.toBe(previous.seed)
})

test('Late cron stops at endAt and excludes conversions recorded after that instant', async () => {
  const { payload } = harness
  const initial = Date.now()
  const ending = at(initial + hour)
  const { id, req, begin } = await draft('scheduled-cutoff', { endAt: ending })
  await begin()
  const exec = pooledExecutor(payload)
  await insertEvents(exec, [
    { type: 'exposure', experimentId: id, phase: 1, arm: 'control', unitId: 'early', unitType: 'visitor',
      ts: at(initial + 1000), dedupeKey: 'cutoff-early-exposure' },
    { type: 'exposure', experimentId: id, phase: 1, arm: 'variantA', unitId: 'late', unitType: 'visitor',
      ts: at(initial + 1000), dedupeKey: 'cutoff-late-exposure' },
    { type: 'conversion', unitId: 'early', unitType: 'visitor', eventName: 'signup', value: 1,
      ts: at(initial + hour - 1000), dedupeKey: 'cutoff-early-signup' },
    { type: 'conversion', unitId: 'late', unitType: 'visitor', eventName: 'signup', value: 1,
      ts: at(initial + 2 * hour), dedupeKey: 'cutoff-late-signup' },
  ])
  vi.setSystemTime(new Date(initial + 4 * hour))
  expect(await runResults(payload, { experimentId: id, sweep: false })).toMatchObject({ ran: 1, failed: 0 })
  expect(await payload.findByID({ collection: 'xp-experiments', overrideAccess: true, id })).toMatchObject({ status: 'stopped', stoppedAt: ending })
  expect(await readPhaseRecord(req, id, 1)).toMatchObject({ endedAt: ending })
  const { docs } = await payload.find({ collection: 'xp-results-snapshots', overrideAccess: true, where: { experiment: { equals: id } } })
  const snapshot = docs[0]!.snapshot as Snapshot
  expect(snapshot.window.to).toBe(ending)
  expect(snapshot.metrics[0]!.perArm.map(arm => [arm.arm, arm.converters])).toEqual([['control', 1], ['variantA', 0]])
})

test('Cron skips a paused test and Resume after its end stops at the rescheduled end', async () => {
  const { payload } = harness
  const initial = Date.now()
  const { id, req, begin } = await draft('paused-cutoff', { endAt: at(initial + hour) })
  await begin()
  await pauseExperiment(req, id, {})
  const ending = at(initial + 2 * hour)
  await rescheduleExperiment(req, id, { endAt: ending })
  vi.setSystemTime(new Date(initial + 3 * hour))
  await expect(rescheduleExperiment(req, id, { endAt: ending })).rejects.toMatchObject({ code: 'reschedule-past', status: 422 })
  await runResults(payload, { experimentId: id, sweep: false })
  expect(await payload.findByID({ collection: 'xp-experiments', overrideAccess: true, id })).toMatchObject({ status: 'paused' })
  expect(await resumeExperiment(req, id)).toMatchObject({ doc: { status: 'stopped', stoppedAt: ending } })
  expect(await readPhaseRecord(req, id, 1)).toMatchObject({ endedAt: ending })
})
