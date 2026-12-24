import { createLocalReq } from '../src/payloadCompat.js'
import { createPayloadRequest } from 'payload'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createIntegrationHarness } from './harness.js'
import { sampleOptions } from '../tests/collections/fixtures.js'
import { start } from '../src/transitions/start.js'
import { stop } from '../src/transitions/stop.js'
import { decide } from '../src/transitions/decide.js'
import { releaseHoldout } from '../src/transitions/releaseHoldout.js'
import { assign } from '../src/runtime/assign.js'
import { pgPoolExecutor } from '../src/db/executor.js'
import { readState } from '../src/db/state.js'
import { handleAllocate, handleArchive, handleDecide, handleMakeContent, handleReleaseHoldout, handleReleasePages, handleStart, handleStop } from '../src/endpoints/transitions.js'
import { handlePreflight } from '../src/endpoints/preflight.js'

// Train-only: no network database access in the lane.
let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
beforeAll(async () => { harness = await createIntegrationHarness() }, 60_000)
afterAll(async () => { await harness?.teardown() })

test.each([false, true])('decide preserves holdout membership, frozen config and stopped slices (layer=%s)', async layered => {
  const { payload } = harness
  const options = sampleOptions()
  const req = await createPayloadRequest({ payload })
  const metric = await payload.create({ collection: 'xp-metrics', req, overrideAccess: true,
    data: { name: 'Decide', slug: `decide-${layered}`, source: 'binomial', direction: 'increase' } })
  const layer = layered ? await payload.create({ collection: 'xp-layers', req, overrideAccess: true,
    data: { name: 'Decide', slug: 'decide-layer', unitType: 'visitor' } }) : null
  const draft = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: 'Decide', slug: `decide-${layered}`, kind: 'code', unitType: 'visitor', allocation: 50, exposurePolicy: 'manual',
    arms: [
      { key: 'control', label: 'Original', kind: 'control', weight: 5 },
      { key: 'variantA', label: 'New title', kind: 'variant', weight: 93 },
      { key: 'holdout', label: 'Holdout', kind: 'holdout', weight: 2 },
    ], targeting: [{ attribute: 'country', op: 'eq', value: 'US' }],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 }, ...(layer ? { layer: layer.id } : {}),
  } })
  const started = await start(req, { experimentId: draft.id, options })
  const exec = Object.assign(pgPoolExecutor(harness.pool), { schemaName: harness.schemaName })
  const before = (await readState(exec))!.manifest!
  await stop(req, { experimentId: draft.id })
  const phases = await payload.find({ collection: 'xp-phases', req, overrideAccess: true, where: { experiment: { equals: draft.id } } })
  const endedAt = phases.docs[0]!.endedAt
  await payload.update({ collection: 'xp-experiments', id: draft.id, req, overrideAccess: true,
    data: { targeting: [{ attribute: 'age', op: 'gt', value: 20 }] } })
  const decided = await decide(req, { experimentId: draft.id, winnerArm: 'variantA', note: 'Ship', confirmation: 'New title' })
  expect(decided.doc.seed).toBe(started.doc.seed)
  expect(decided.doc.layerSlices).toEqual(started.doc.layerSlices)
  const rounds = await payload.find({ collection: 'xp-phases', req, overrideAccess: true, sort: 'phase', where: { experiment: { equals: draft.id } } })
  expect(rounds.docs[0]!.endedAt).toBe(endedAt)
  expect(rounds.docs[1]).toMatchObject({ phaseKind: 'rollout', seed: started.doc.seed,
    targeting: [{ attribute: 'country', op: 'eq', value: 'US', type: 'string' }] })
  const after = (await readState(exec))!.manifest!
  let holdouts = 0
  for (let i = 0; i < 10000; i++) {
    const unit = { visitorId: String(i), consent: true }
    const a = assign(before, unit, { country: 'US' }, { now: Date.now() }).bySlug[`decide-${layered}`]!
    const b = assign(after, unit, { country: 'US' }, { now: Date.now() }).bySlug[`decide-${layered}`]!
    expect(b.arm === 'holdout').toBe(a.arm === 'holdout')
    if (b.arm === 'holdout') holdouts++
  }
  expect(holdouts).toBeGreaterThan(20)
  const released = await releaseHoldout(req, { experimentId: draft.id })
  expect(released.doc.layerSlices).toEqual([])
  expect(released.doc.decision).toHaveProperty('holdoutReleasedAt')
})

test('round-bound requests refuse the previous round without changing the test, phase records or manifest', async () => {
  const { payload } = harness
  const options = sampleOptions()
  const req = await createLocalReq({}, payload)
  const metric = await payload.create({ collection: 'xp-metrics', req, overrideAccess: true,
    data: { name: 'Round guard', slug: 'round-guard', source: 'binomial', direction: 'increase' } })
  const draft = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: 'Round guard', slug: 'round-guard', kind: 'code', unitType: 'visitor', allocation: 100, exposurePolicy: 'manual',
    arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50 }, { key: 'variantA', label: 'New title', kind: 'variant', weight: 50 }],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  const first = await start(req, { experimentId: draft.id, options })
  await stop(req, { experimentId: draft.id })
  const restarted = await start(req, { experimentId: draft.id, options })
  expect(restarted.doc.phase).not.toBe(first.doc.phase)

  const call = async (handle: typeof handleDecide, data?: Record<string, unknown>) => {
    const request = await createLocalReq({}, payload)
    request.routeParams = { id: String(draft.id) }
    request.data = data
    return handle(request, { options })
  }
  const preflight = await call(handlePreflight)
  expect(preflight.status).toBe(200)
  expect(await preflight.json()).toMatchObject({ document: { status: 'running', phase: restarted.doc.phase, updatedAt: restarted.doc.updatedAt } })

  const exec = Object.assign(pgPoolExecutor(harness.pool), { schemaName: harness.schemaName })
  const readDoc = () => payload.findByID({ collection: 'xp-experiments', id: draft.id, req, overrideAccess: true })
  const readPhases = () => payload.find({ collection: 'xp-phases', req, overrideAccess: true, sort: 'phase', where: { experiment: { equals: draft.id } } })
  const [originalDoc, originalPhases, originalState] = await Promise.all([readDoc(), readPhases(), readState(exec)])
  const guarded = [
    [handleDecide, { winnerArm: 'variantA', note: 'Ship', confirmation: 'New title' }],
    [handleArchive, { mode: 'stopped' }],
    [handleArchive, { mode: 'discard', confirmation: 'discard winner' }],
    [handleMakeContent, {}], [handleReleaseHoldout, {}], [handleReleasePages, {}],
  ] as const
  for (const [handle, body] of guarded) {
    const response = await call(handle, { ...body, phase: first.doc.phase })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ errors: [{ code: 'round-changed',
      message: 'This test is on a different round. Review the current round and try again.' }] })
  }
  for (const [handle, body] of [...guarded, [handleStart, {}], [handleStop, {}], [handleAllocate, { allocation: 100 }]] as const) {
    for (const phase of ['1', -1]) {
      const response = await call(handle, { ...body, phase })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ errors: [{ code: 'invalid-body' }] })
    }
  }
  expect(await readDoc()).toEqual(originalDoc)
  expect(await readPhases()).toEqual(originalPhases)
  expect(await readState(exec)).toEqual(originalState)

  const matching = await call(handleDecide, { phase: restarted.doc.phase, winnerArm: 'variantA', note: 'Ship', confirmation: 'New title' })
  expect(matching.status).toBe(200)
  expect((await matching.json()).doc).toMatchObject({ status: 'decided', decision: { winnerArm: 'variantA' } })
  const archived = await call(handleArchive, { mode: 'discard', confirmation: 'discard winner' })
  expect(archived.status).toBe(200)
  expect((await archived.json()).doc).toMatchObject({ status: 'archived', phase: restarted.doc.phase, decision: { winnerArm: null } })
})

test('omitting phase applies decide, release-holdout, make-content and release-pages to the current round', async () => {
  const { payload } = harness
  const options = sampleOptions()
  const req = await createLocalReq({}, payload)
  const metric = await payload.create({ collection: 'xp-metrics', req, overrideAccess: true,
    data: { name: 'Page rounds', slug: 'page-rounds', source: 'binomial', direction: 'increase' } })
  const draft = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: 'Page rounds', slug: 'page-rounds', kind: 'page', unitType: 'visitor', allocation: 100, exposurePolicy: 'pageview',
    arms: [
      { key: 'control', label: 'Original', kind: 'control', weight: 45, pageTarget: '/page-rounds' },
      { key: 'variantA', label: 'New title', kind: 'variant', weight: 45, pageTarget: '/page-rounds-variant' },
      { key: 'holdout', label: 'Holdout', kind: 'holdout', weight: 10 },
    ],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14 },
  } })
  await start(req, { experimentId: draft.id, options })
  await stop(req, { experimentId: draft.id })
  const restarted = await start(req, { experimentId: draft.id, options })
  const rolloutPhase = Number(restarted.doc.phase) + 1
  const call = async (handler: typeof handleDecide, data?: Record<string, unknown>) => {
    const request = await createLocalReq({}, payload)
    request.routeParams = { id: String(draft.id) }
    request.data = data
    const response = await handler(request, { options })
    return { status: response.status, body: await response.json() }
  }
  expect(await call(handleDecide, { winnerArm: 'variantA', note: 'Ship', confirmation: 'New title' })).toMatchObject({
    status: 200, body: { doc: { status: 'decided', phase: rolloutPhase, decision: { winnerArm: 'variantA' } } },
  })
  expect(await call(handleReleaseHoldout)).toMatchObject({
    status: 200, body: { doc: { phase: rolloutPhase, decision: { holdoutReleasedAt: expect.any(String) } } },
  })
  expect(await call(handleMakeContent)).toMatchObject({ status: 200, body: { doc: { status: 'archived', phase: rolloutPhase } } })
  expect(await call(handleReleasePages)).toMatchObject({
    status: 200, body: { doc: { phase: rolloutPhase, decision: { pagesReleasedAt: expect.any(String) } } },
  })
})
