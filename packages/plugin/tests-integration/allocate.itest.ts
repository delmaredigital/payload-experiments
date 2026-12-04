import { createLocalReq } from '../src/payloadCompat.js'
import { createPayloadRequest } from 'payload'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createIntegrationHarness } from './harness.js'
import { sampleOptions } from '../tests/collections/fixtures.js'
import { start } from '../src/transitions/start.js'
import { allocate } from '../src/transitions/allocate.js'
import { stop } from '../src/transitions/stop.js'
import { assign } from '../src/runtime/assign.js'
import { pgPoolExecutor } from '../src/db/executor.js'
import { readState } from '../src/db/state.js'
import { handleAllocate, handleStart, handleStop } from '../src/endpoints/transitions.js'

// Train-only: written in CORE-10b; never run against a network DB in the lane.
let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
beforeAll(async () => { harness = await createIntegrationHarness() }, 60_000)
afterAll(async () => { await harness?.teardown() })

test.each([false, true])('allocate widens assignment without moving enrolled units (layer=%s)', async layered => {
  const { payload } = harness
  const options = sampleOptions()
  const req = await createPayloadRequest({ payload })
  const suffix = layered ? 'layer' : 'coverage'
  const metric = await payload.create({ collection: 'xp-metrics', req, overrideAccess: true,
    data: { name: 'Signups', slug: `allocate-${suffix}`, source: 'binomial', direction: 'increase' } })
  const layer = layered ? await payload.create({ collection: 'xp-layers', req, overrideAccess: true,
    data: { name: 'Allocation', slug: 'allocation-layer', unitType: 'visitor' } }) : null
  const draft = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: 'Allocation', slug: `allocate-${suffix}`, kind: 'code', unitType: 'visitor', allocation: 20,
    exposurePolicy: 'manual', metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
    ...(layer ? { layer: layer.id } : {}),
  } })
  const started = await start(req, { experimentId: draft.id, options })
  const exec = Object.assign(pgPoolExecutor(harness.pool), { schemaName: harness.schemaName })
  const before = (await readState(exec))!.manifest!
  const raised = await allocate(req, { experimentId: draft.id, allocation: 60 })
  const after = (await readState(exec))!.manifest!
  expect(raised.revision).toBe(started.revision + 1)
  expect(raised.doc.seed).toBe(started.doc.seed)
  expect(after.experiments.find(e => e.id === draft.id)!.coverage).toBe(layered ? 1 : 0.6)
  let enrolled = 0
  for (let i = 0; i < 10000; i++) {
    const unit = { visitorId: String(i), consent: true }
    const a = assign(before, unit, {}, { now: Date.now() }).bySlug[`allocate-${suffix}`]!
    if (a.exposable) {
      enrolled++
      expect(assign(after, unit, {}, { now: Date.now() }).bySlug[`allocate-${suffix}`]).toMatchObject({ arm: a.arm, exposable: true })
    }
  }
  expect(enrolled).toBeGreaterThan(1000)
  const phases = await payload.find({ collection: 'xp-phases', req, overrideAccess: true,
    where: { experiment: { equals: draft.id } }, depth: 0 })
  expect(phases.docs[0]!.allocationChanges).toEqual([{ at: expect.any(String), from: 20, to: 60 }])
  if (layered) {
    expect(raised.doc.layerSlices).toHaveLength(60)
    expect(raised.doc.layerSlices).toEqual(expect.arrayContaining(started.doc.layerSlices as number[]))
  }
  const stopped = await stop(req, { experimentId: draft.id })
  expect(stopped.doc.layerSlices).toEqual([])
})

test('stop, allocate and start guard the displayed round and accept an omitted phase', async () => {
  const { payload } = harness
  const options = sampleOptions()
  const req = await createLocalReq({}, payload)
  const metric = await payload.create({ collection: 'xp-metrics', req, overrideAccess: true,
    data: { name: 'Round actions', slug: 'round-actions', source: 'binomial', direction: 'increase' } })
  const layer = await payload.create({ collection: 'xp-layers', req, overrideAccess: true,
    data: { name: 'Round actions', slug: 'round-actions', unitType: 'visitor' } })
  const draft = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: 'Round actions', slug: 'round-actions', kind: 'code', unitType: 'visitor', allocation: 20, layer: layer.id,
    exposurePolicy: 'manual', metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  const exec = Object.assign(pgPoolExecutor(harness.pool), { schemaName: harness.schemaName })
  const readStateAndRecords = () => Promise.all([
    payload.findByID({ collection: 'xp-experiments', id: draft.id, req, overrideAccess: true }),
    payload.find({ collection: 'xp-phases', req, overrideAccess: true, sort: 'phase', where: { experiment: { equals: draft.id } } }),
    readState(exec),
  ])
  const call = async (handler: typeof handleStart, data?: Record<string, unknown>) => {
    const request = await createLocalReq({}, payload)
    request.routeParams = { id: String(draft.id) }
    request.data = data
    const response = await handler(request, { options })
    return { status: response.status, body: await response.json() }
  }
  const started = (phase: number) => ({ status: 200, body: { doc: { status: 'running', phase } } })
  const stopped = (phase: number) => ({ status: 200, body: { doc: { status: 'stopped', phase, layerSlices: [] } } })
  const stale = { status: 409, body: { errors: [{ code: 'round-changed' }] } }
  expect(await call(handleStart)).toMatchObject(started(1))
  expect(await call(handleStop)).toMatchObject(stopped(1))
  expect(await call(handleStart)).toMatchObject(started(2))

  const running = await readStateAndRecords()
  expect(await call(handleStop, { phase: 1 })).toMatchObject(stale)
  expect(await readStateAndRecords()).toEqual(running)
  expect(await call(handleAllocate, { phase: 1, allocation: 40 })).toMatchObject(stale)
  expect(await readStateAndRecords()).toEqual(running)
  expect(await call(handleAllocate, { phase: 2, allocation: 40 })).toMatchObject({ status: 200, body: { doc: { phase: 2, allocation: 40 } } })
  expect(await call(handleAllocate, { allocation: 60 })).toMatchObject({ status: 200, body: { doc: { phase: 2, allocation: 60 } } })
  expect(await call(handleStop, { phase: 2 })).toMatchObject(stopped(2))

  const ended = await readStateAndRecords()
  expect(await call(handleStart, { phase: 1 })).toMatchObject(stale)
  expect(await readStateAndRecords()).toEqual(ended)
  expect(await call(handleStart, { phase: 2 })).toMatchObject(started(3))
})
