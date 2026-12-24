import { commitTransaction, initTransaction, killTransaction, type Access, type PayloadRequest } from 'payload'
import { createLocalReq } from '../src/payloadCompat.js'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import * as locks from '../src/db/locks.js'
import * as txids from '../src/db/txid.js'
import { startExperiment } from '../src/exports/rsc.js'
import * as manifests from '../src/manifest/compile.js'
import { xpOptionsFromReq } from '../src/options/fromReq.js'
import type { DocId, FlagPoint } from '../src/types/contracts.js'
import type { ErrorEnvelope, StartExperimentWarning, TransitionSuccess } from '../src/types/endpoints.js'
import type { Manifest } from '../src/types/manifest.js'
import { createIntegrationHarness } from './harness.js'

let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let manager: NonNullable<PayloadRequest['user']>
let metricId: DocId
const manage = vi.fn(({ req }: { req: PayloadRequest }) => req.user?.email === 'start-manager@example.test')
const readPages = vi.fn<Access>(({ req }) => req.user ? manage({ req }) : { _status: { equals: 'published' } })
const flagPlacements = vi.fn<NonNullable<FlagPoint['placements']>>(async ({ arms }) => arms.map(arm => ({ arm, ok: true })))
const findByPath = vi.fn(async (path: string, req: PayloadRequest) => {
  const { docs } = await req.payload.find({ collection: 'start-pages', req, overrideAccess: false, depth: 0, limit: 1,
    where: { and: [{ path: { equals: path } }, { _status: { equals: 'published' } }] } })
  return docs[0] ? { id: docs[0].id, published: true } : null
})

beforeAll(async () => {
  harness = await createIntegrationHarness({ manage, puckCollections: ['start-pages'], collections: [{
    slug: 'start-pages', versions: { drafts: true }, access: { read: readPages },
    fields: [{ name: 'title', type: 'text' }, { name: 'path', type: 'text' }, { name: 'puckData', type: 'json' }],
  }], pages: { collections: [{ slug: 'start-pages', pathOf: doc => typeof doc.path === 'string' ? doc.path : null, findByPath }] } })
  const { payload } = harness
  const user = await payload.create({ collection: 'users', overrideAccess: true,
    data: { email: 'start-manager@example.test', password: 'integration-only-password' } })
  manager = { ...user, collection: 'users' }
  const req = await createLocalReq({ user: manager }, payload)
  xpOptionsFromReq(req).flagPoints![0]!.placements = flagPlacements
  const metric = await payload.create({ collection: 'xp-metrics', req, overrideAccess: true,
    data: { name: 'Start goal', slug: 'start-goal', source: 'events:signup', direction: 'increase' } })
  metricId = metric.id
})
afterAll(async () => { await harness?.teardown() })

function experimentSlot({ id, slug }: { id: DocId; slug: string }, children: unknown[] = []) {
  return { type: 'ExperimentSlot', props: {
    id: `slot-${slug}`, experiment: { id, slug },
    control: [{ type: 'Text', props: { id: `original-${slug}`, text: 'Original' } }, ...children],
    variantA: [{ type: 'Text', props: { id: `variant-${slug}`, text: 'Variant' } }],
  } }
}

async function publishPage(path: string, content: ReturnType<typeof experimentSlot>[] = [], req?: PayloadRequest) {
  return harness.payload.create({ collection: 'start-pages', req, overrideAccess: true,
    data: { title: path, path, _status: 'published', puckData: { root: { props: {} }, content } } })
}

async function draft(slug: string, kind: 'block' | 'flag', { placed = true, req, layer, primary = metricId }: {
  placed?: boolean; req?: PayloadRequest; layer?: DocId; primary?: DocId
} = {}) {
  const { payload } = harness
  const experiment = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: slug, slug, kind, unitType: 'visitor', allocation: layer === undefined ? 70 : 100,
    ...(layer === undefined ? {} : { layer }),
    ...(kind === 'flag' ? { flagPoint: 'cta', exposurePolicy: 'manual' } : { exposurePolicy: 'render' }),
    arms: [
      { key: 'control', kind: 'control', label: 'Original', weight: 50, ...(kind === 'block' ? { slot: 'control' } : {}) },
      { key: 'variantA', kind: 'variant', label: 'Variant A', weight: 50, ...(kind === 'block' ? { slot: 'variantA' } : { params: { title: 'Try it' } }) },
    ],
    metrics: { primary }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  if (kind === 'block' && placed) await publishPage(`/${slug}`, [experimentSlot({ id: experiment.id, slug })], req)
  return { id: experiment.id, slug }
}

async function pageDraft(slug: string, original: string, variant: string) {
  const experiment = await harness.payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
    name: slug, slug, kind: 'page', pageCollection: 'start-pages', unitType: 'visitor', allocation: 70, exposurePolicy: 'pageview',
    arms: [
      { key: 'control', kind: 'control', label: 'Original', weight: 50, pageTarget: original },
      { key: 'variantA', kind: 'variant', label: 'Variant A', weight: 50, pageTarget: variant },
    ],
    metrics: { primary: metricId }, analysis: { plannedDurationDays: 14 },
  } })
  return { id: experiment.id, slug }
}

async function endpoint(action: 'start' | 'stop' | 'decide' | 'archive', id: DocId, user: PayloadRequest['user'] = manager, data?: Record<string, unknown>) {
  const { payload } = harness
  const req = await createLocalReq({ user: user ?? undefined, req: { routeParams: { id: String(id) }, data } }, payload)
  const route = payload.config.endpoints.find(route => route.path === `/xp/experiments/:id/${action}`)!
  return route.handler(req)
}

async function state() {
  const result = await harness.payload.findGlobal({ slug: 'xp-state', overrideAccess: true, depth: 0 })
  return { revision: Number(result.revision ?? 0), manifest: result.manifest as Manifest | null }
}

const read = (id: DocId) => harness.payload.findByID({ collection: 'xp-experiments', id, overrideAccess: true, depth: 0 })
const phases = async (id: DocId) => (await harness.payload.find({ collection: 'xp-phases', overrideAccess: true, depth: 0,
  where: { experiment: { equals: id } }, sort: 'phase' })).docs

async function verifyStart(experiment: { id: DocId; slug: string }, phase: number, revision: number) {
  const doc = await read(experiment.id)
  expect(doc).toMatchObject({ ...experiment, status: 'running', phase, startedAt: expect.any(String) })
  expect(doc.seed).toMatch(/^[a-f0-9]{32}\|$/)
  const records = await phases(experiment.id)
  expect(records).toHaveLength(phase)
  expect(records.at(-1)).toMatchObject({ experiment: experiment.id, phase, phaseKind: 'test', seed: doc.seed,
    startedAt: doc.startedAt, contentChanges: [], metricDefinitions: [expect.objectContaining({ metricId, role: 'primary', browserWritable: true })] })
  const stored = await state()
  expect(stored.revision).toBe(revision)
  expect(stored.manifest?.revision).toBe(revision)
  const row = stored.manifest?.experiments.find(row => row.id === experiment.id)
  expect(row).toMatchObject({ ...experiment, status: 'running', phase, seed: doc.seed })
  return { seed: doc.seed, manifestEntry: { ...row, id: undefined, slug: undefined, seed: undefined } }
}

async function startViaEndpoint(experiment: { id: DocId; slug: string }, phase: number) {
  const expected = (await state()).revision + 1
  const response = await endpoint('start', experiment.id)
  expect(response.status).toBe(200)
  const result: TransitionSuccess = await response.json()
  expect(result).toMatchObject({ doc: { id: experiment.id, status: 'running', phase }, revision: expected })
  return verifyStart(experiment, phase, expected)
}

test.each(['block', 'flag'] as const)('conditionally starts a ready %s draft and matches the endpoint', async kind => {
  const system = await draft(`system-${kind}`, kind)
  const viaEndpoint = await draft(`endpoint-${kind}`, kind)
  const experiment = kind === 'block' ? { id: system.id } : { slug: system.slug }
  const expected = (await state()).revision + 1
  expect((await endpoint('start', system.id, null)).status).toBe(401)
  manage.mockClear()
  readPages.mockClear()
  flagPlacements.mockClear()
  await expect(startExperiment(harness.payload, { experiment, onlyIfNeverStarted: true })).resolves.toEqual({
    status: 'started', phase: 1, revision: expected, warnings: [],
  })
  expect(manage).not.toHaveBeenCalled()
  expect(readPages).not.toHaveBeenCalled()
  if (kind === 'flag') expect(flagPlacements).toHaveBeenCalledWith({ experimentId: system.id, arms: ['control', 'variantA'], req: expect.objectContaining({ user: null }) })
  const started = await verifyStart(system, 1, expected)
  if (kind === 'flag') {
    await expect(startExperiment(harness.payload, { experiment: viaEndpoint })).resolves.toMatchObject({ status: 'refused', code: 'occupied-in-range' })
    expect((await state()).revision).toBe(expected)
    expect((await endpoint('stop', system.id)).status).toBe(200)
  }
  expect(started.manifestEntry).toEqual((await startViaEndpoint(viaEndpoint, 1)).manifestEntry)
  if (kind === 'flag') expect((await endpoint('stop', viaEndpoint.id)).status).toBe(200)
})

test('starts a whole-page test with the same published paths and manifest as the endpoint', async () => {
  const original = '/whole-page-original', variant = '/whole-page-variant'
  await publishPage(original)
  await publishPage(variant)
  const system = await pageDraft('whole-page-system', original, variant)
  const viaEndpoint = await pageDraft('whole-page-endpoint', original, variant)
  const revision = (await state()).revision + 1
  findByPath.mockClear()
  await expect(startExperiment(harness.payload, { experiment: system })).resolves.toEqual({ status: 'started', phase: 1, revision, warnings: [] })
  for (const path of [original, variant]) {
    expect(findByPath).toHaveBeenCalledWith(path, expect.objectContaining({ user: null }))
  }
  const started = await verifyStart(system, 1, revision)
  expect(started.manifestEntry).toMatchObject({ kind: 'page', exposurePolicy: 'pageview', arms: [
    expect.objectContaining({ key: 'control', pageTarget: original }), expect.objectContaining({ key: 'variantA', pageTarget: variant }),
  ] })
  expect((await endpoint('stop', system.id)).status).toBe(200)
  expect(started.manifestEntry).toEqual((await startViaEndpoint(viaEndpoint, 1)).manifestEntry)
})

test('starts a layered test with the same frozen slices and manifest as the endpoint', async () => {
  const layer = await harness.payload.create({ collection: 'xp-layers', overrideAccess: true,
    data: { name: 'Start layer', slug: 'start-layer', unitType: 'visitor' } })
  const system = await draft('layer-system', 'block', { layer: layer.id })
  const viaEndpoint = await draft('layer-endpoint', 'block', { layer: layer.id })
  const revision = (await state()).revision + 1
  await expect(startExperiment(harness.payload, { experiment: system })).resolves.toEqual({ status: 'started', phase: 1, revision, warnings: [] })
  const started = await verifyStart(system, 1, revision)
  const slices = Array.from({ length: 100 }, (_, index) => index)
  expect(started.manifestEntry).toMatchObject({ coverage: 1, layer: { slug: layer.slug, slices } })
  expect((await phases(system.id))[0]?.analysis).toMatchObject({ layerSlices: slices })
  expect((await endpoint('stop', system.id)).status).toBe(200)
  expect(started.manifestEntry).toEqual((await startViaEndpoint(viaEndpoint, 1)).manifestEntry)
  expect((await phases(viaEndpoint.id))[0]?.analysis).toMatchObject({ layerSlices: slices })
})

test('returns the same revenue-cap warning entries as the endpoint', async () => {
  const metric = await harness.payload.create({ collection: 'xp-metrics', overrideAccess: true,
    data: { name: 'Revenue goal', slug: 'start-revenue', source: 'revenue', direction: 'increase' } })
  const system = await draft('warning-system', 'block', { primary: metric.id })
  const viaEndpoint = await draft('warning-endpoint', 'block', { primary: metric.id })
  const response = await endpoint('start', viaEndpoint.id)
  expect(response.status).toBe(200)
  const result: TransitionSuccess & { detail?: StartExperimentWarning[] } = await response.json()
  expect(result.detail).toEqual([{ metricId: metric.id, message: 'Fewer than 20 history units; no cap was applied.' }])
  await expect(startExperiment(harness.payload, { experiment: system })).resolves.toEqual({
    status: 'started', phase: 1, revision: result.revision + 1, warnings: result.detail,
  })
})

test('returns the endpoint readiness refusal and leaves the experiment, phases and manifest intact', async () => {
  const experiment = await draft('missing-placement', 'block', { placed: false })
  const before = await state()
  const original = await read(experiment.id)
  const response = await endpoint('start', experiment.id)
  expect(response.status).toBe(422)
  const { errors }: ErrorEnvelope = await response.json()
  expect(errors[0]?.code).toBe('no-placements')
  await expect(startExperiment(harness.payload, { experiment })).resolves.toEqual({ status: 'refused', ...errors[0] })
  await expect(startExperiment(harness.payload, { experiment, onlyIfNeverStarted: true })).resolves.toEqual({ status: 'refused', ...errors[0] })
  expect(await read(experiment.id)).toEqual(original)
  expect(await phases(experiment.id)).toEqual([])
  expect(await state()).toEqual(before)
})

test('refuses an interacting test with the same code and placement detail as the endpoint', async () => {
  const block = await draft('interacting-block', 'block')
  await publishPage('/interacting-variant')
  const page = await pageDraft('interacting-page', '/interacting-block', '/interacting-variant')
  await startViaEndpoint(page, 1)
  const before = await state()
  const response = await endpoint('start', block.id)
  expect(response.status).toBe(422)
  const { errors }: ErrorEnvelope = await response.json()
  expect(errors[0]).toMatchObject({ code: 'interacting-tests', detail: [{
    experimentId: page.id, slug: page.slug, path: '/interacting-block', status: 'running', version: false,
  }] })
  await expect(startExperiment(harness.payload, { experiment: block })).resolves.toEqual({ status: 'refused', ...errors[0] })
  expect(await state()).toEqual(before)
})

test('refuses both nested tests with the same code and placement detail as the endpoint', async () => {
  const { payload } = harness
  const outer = await draft('nested-outer', 'block', { placed: false })
  const inner = await draft('nested-inner', 'block', { placed: false })
  const page = await publishPage('/nested-tests', [experimentSlot(outer), experimentSlot(inner)])
  const puckData = { root: { props: {} }, content: [experimentSlot(outer, [experimentSlot(inner)])] }
  const req = await createLocalReq({ user: manager }, payload)
  // Seed a published placement from before the nesting rule, including its latest version.
  await payload.db.updateOne({ collection: 'start-pages', id: page.id, req, data: { puckData } })
  await payload.update({ collection: 'start-pages', id: page.id, req, overrideAccess: true, data: { puckData, _status: 'published' } })
  const before = await state()
  for (const experiment of [outer, inner]) {
    const response = await endpoint('start', experiment.id)
    expect(response.status).toBe(422)
    const { errors }: ErrorEnvelope = await response.json()
    expect(errors[0]).toMatchObject({ code: 'nested-tests', detail: [{
      collection: 'start-pages', id: page.id, outerSlug: outer.slug, innerSlug: inner.slug,
    }] })
    await expect(startExperiment(payload, { experiment })).resolves.toEqual({ status: 'refused', ...errors[0] })
  }
  expect(await state()).toEqual(before)
})

test('restarts a stopped test with the same new phase and fresh seed rules as the endpoint', async () => {
  const system = await draft('restart-system', 'block')
  const viaEndpoint = await draft('restart-endpoint', 'block')
  for (const experiment of [system, viaEndpoint]) {
    await startViaEndpoint(experiment, 1)
    expect((await endpoint('stop', experiment.id)).status).toBe(200)
  }
  const previous = (await phases(system.id))[0]!
  const expected = (await state()).revision + 1
  await expect(startExperiment(harness.payload, { experiment: { id: system.id } })).resolves.toEqual({ status: 'started', phase: 2, revision: expected, warnings: [] })
  const restarted = await verifyStart(system, 2, expected)
  expect(restarted.seed).not.toBe(previous.seed)
  expect((await phases(system.id))[0]).toEqual(previous)
  expect(restarted.manifestEntry).toEqual((await startViaEndpoint(viaEndpoint, 2)).manifestEntry)
})

test.each(['stopped', 'running', 'decided', 'archived'] as const)('a conditional start refuses a %s test without writing', async status => {
  const experiment = await draft(`first-start-${status}`, 'block')
  await startViaEndpoint(experiment, 1)
  if (status === 'stopped' || status === 'archived') expect((await endpoint('stop', experiment.id)).status).toBe(200)
  if (status === 'archived') expect((await endpoint('archive', experiment.id, manager, { mode: 'stopped' })).status).toBe(200)
  if (status === 'decided') {
    const response = await endpoint('decide', experiment.id, manager, { winnerArm: 'control', confirmation: 'Original', note: 'Keep the Original' })
    expect(response.status).toBe(200)
  }
  const original = await read(experiment.id)
  const records = await phases(experiment.id)
  const before = await state()
  expect(original.status).toBe(status)
  expect(records).toHaveLength(1)
  await expect(startExperiment(harness.payload, { experiment, onlyIfNeverStarted: true })).resolves.toEqual({
    status: 'refused', code: 'first-start-only',
    message: `Only a draft that has never started can start this way. The test is currently ${status}.`,
    detail: { status, phase: 1 },
  })
  expect(await read(experiment.id)).toEqual(original)
  expect(await phases(experiment.id)).toEqual(records)
  expect(await state()).toEqual(before)
})

test('two conditional calls at the lock boundary create only one phase and revision', async () => {
  const experiment = await draft('concurrent-first-start', 'block')
  const { id, slug } = experiment
  const revision = (await state()).revision + 1
  let release!: () => void
  let arrivals = 0
  const bothAtLock = new Promise<void>(resolve => { release = resolve })
  const lock = locks.lockTransitionScope
  const waitForOtherStart: typeof lock = async (...args) => {
    if (++arrivals === 2) release()
    await bothAtLock
    return lock(...args)
  }
  const barrier = vi.spyOn(locks, 'lockTransitionScope').mockImplementationOnce(waitForOtherStart).mockImplementationOnce(waitForOtherStart)
  try {
    const results = await Promise.all([
      startExperiment(harness.payload, { experiment: { id }, onlyIfNeverStarted: true }).finally(release),
      startExperiment(harness.payload, { experiment: { slug }, onlyIfNeverStarted: true }).finally(release),
    ])
    expect(arrivals).toBe(2)
    expect(results).toEqual(expect.arrayContaining([
      { status: 'started', phase: 1, revision, warnings: [] },
      { status: 'refused', code: 'first-start-only', message: 'Only a draft that has never started can start this way. The test is currently running.', detail: { status: 'running', phase: 1 } },
    ]))
    await verifyStart(experiment, 1, revision)
  } finally {
    barrier.mockRestore()
  }
})

test.each(['draft', 'running'] as const)('a conditional call with a %s snapshot refuses after an endpoint stop', async snapshot => {
  const experiment = await draft(`stop-before-first-start-${snapshot}`, 'block')
  if (snapshot === 'running') await startViaEndpoint(experiment, 1)
  let arrived!: () => void
  let release!: () => void
  const atLock = new Promise<void>(resolve => { arrived = resolve })
  const proceed = new Promise<void>(resolve => { release = resolve })
  const lock = locks.lockTransitionScope
  const barrier = vi.spyOn(locks, 'lockTransitionScope').mockImplementationOnce(async (...args) => {
    arrived()
    await proceed
    return lock(...args)
  })
  const pending = startExperiment(harness.payload, { experiment, onlyIfNeverStarted: true })
  try {
    expect(await Promise.race([atLock.then(() => 'at lock'), pending.then(() => 'finished')])).toBe('at lock')
    if (snapshot === 'draft') await startViaEndpoint(experiment, 1)
    expect((await endpoint('stop', experiment.id)).status).toBe(200)
    const original = await read(experiment.id)
    const before = await state()
    const records = await phases(experiment.id)
    expect(original).toMatchObject({ status: 'stopped', phase: 1 })
    release()
    await expect(pending).resolves.toEqual({
      status: 'refused', code: 'first-start-only',
      message: 'Only a draft that has never started can start this way. The test is currently stopped.',
      detail: { status: 'stopped', phase: 1 },
    })
    expect(await read(experiment.id)).toEqual(original)
    expect(await phases(experiment.id)).toEqual(records)
    expect(await state()).toEqual(before)
  } finally {
    release()
    await pending.catch(() => {})
    barrier.mockRestore()
  }
})

test('two concurrent calls create only one phase and only one revision', async () => {
  const experiment = await draft('concurrent-start', 'block')
  const id = typeof experiment.id === 'string' ? experiment.id.toUpperCase() : experiment.id
  const expected = (await state()).revision + 1
  const results = await Promise.all([
    startExperiment(harness.payload, { experiment: { id } }),
    startExperiment(harness.payload, { experiment: { slug: experiment.slug } }),
  ])
  expect(results.filter(result => result.status === 'started')).toEqual([{ status: 'started', phase: 1, revision: expected, warnings: [] }])
  const refused = results.filter(result => result.status === 'refused')
  expect(refused).toHaveLength(1)
  expect(['invalid-status', 'stale-draft']).toContain(refused[0]?.code)
  await verifyStart(experiment, 1, expected)
})

test('racing system and endpoint Starts create only one phase and one revision', async () => {
  const experiment = await draft('endpoint-race', 'flag')
  const revision = (await state()).revision + 1
  let arrivals = 0
  let release!: () => void
  const bothInPreflight = new Promise<void>(resolve => { release = resolve })
  const waitForOtherStart: NonNullable<FlagPoint['placements']> = async ({ arms }) => {
    if (++arrivals === 2) release()
    await bothInPreflight
    return arms.map(arm => ({ arm, ok: true }))
  }
  flagPlacements.mockImplementationOnce(waitForOtherStart).mockImplementationOnce(waitForOtherStart)
  const [system, response] = await Promise.all([
    startExperiment(harness.payload, { experiment }).finally(release),
    endpoint('start', experiment.id).finally(release),
  ])
  const reply = await response.json()
  expect(arrivals).toBe(2)
  const raceRefusal = expect.stringMatching(/^(invalid-status|stale-draft)$/)
  if (system.status === 'started') {
    expect(system).toEqual({ status: 'started', phase: 1, revision, warnings: [] })
    expect(response.status).toBe(422)
    expect(reply).toMatchObject({ errors: [{ code: raceRefusal }] })
  } else {
    expect(system).toMatchObject({ status: 'refused', code: raceRefusal })
    expect(response.status).toBe(200)
    expect(reply).toMatchObject({ doc: { id: experiment.id, status: 'running', phase: 1 }, revision })
  }
  await verifyStart(experiment, 1, revision)
})

test('a system Start failure after writing the manifest rolls back the phase, status, revision and manifest', async () => {
  const experiment = await draft('system-rollback', 'block')
  const before = await state()
  const original = await read(experiment.id)
  const failure = new Error('Fail after manifest write')
  const buildAndStoreManifest = manifests.buildAndStoreManifest
  const build = vi.spyOn(manifests, 'buildAndStoreManifest').mockImplementationOnce(async (...args) => {
    const manifest = await buildAndStoreManifest(...args)
    expect(manifest.revision).toBe(before.revision + 1)
    expect(manifest.experiments).toContainEqual(expect.objectContaining({ id: experiment.id, status: 'running', phase: 1 }))
    throw failure
  })
  try {
    await expect(startExperiment(harness.payload, { experiment })).rejects.toBe(failure)
  } finally { build.mockRestore() }
  expect(await read(experiment.id)).toEqual(original)
  expect(await phases(experiment.id)).toEqual([])
  expect(await state()).toEqual(before)
})

test('a thrown commit-unverified error can leave the system Start committed', async () => {
  const experiment = await draft('commit-unverified', 'block')
  const revision = (await state()).revision + 1
  const verify = vi.spyOn(txids, 'txidStatus').mockResolvedValueOnce(null)
  try {
    await expect(startExperiment(harness.payload, { experiment })).rejects.toMatchObject({ code: 'commit-unverified' })
  } finally { verify.mockRestore() }
  await verifyStart(experiment, 1, revision)
})

test('refuses an open caller transaction and leaves it usable for commit', async () => {
  const { payload } = harness
  const req = await createLocalReq({ user: manager }, payload)
  const before = await state()
  expect(await initTransaction(req)).toBe(true)
  const transactionID = req.transactionID
  try {
    const experiment = await draft('inside-caller-transaction', 'block', { req })
    await expect(startExperiment(payload, { experiment, req })).resolves.toMatchObject({ status: 'refused', code: 'transaction-open' })
    expect(req.transactionID).toBe(transactionID)
    expect(await state()).toEqual(before)
    await commitTransaction(req)
    expect(await read(experiment.id)).toMatchObject({ status: 'draft', phase: 0 })
    const expected = before.revision + 1
    await expect(startExperiment(payload, { experiment, req })).resolves.toEqual({ status: 'started', phase: 1, revision: expected, warnings: [] })
    await verifyStart(experiment, 1, expected)
  } finally { await killTransaction(req) }
})
