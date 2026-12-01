import { commitTransaction, createLocalReq, initTransaction, killTransaction, type PayloadRequest } from 'payload'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { startExperiment } from '../src/exports/rsc.js'
import { xpOptionsFromReq } from '../src/options/fromReq.js'
import type { DocId, FlagPoint } from '../src/types/contracts.js'
import type { ErrorEnvelope, TransitionSuccess } from '../src/types/endpoints.js'
import type { Manifest } from '../src/types/manifest.js'
import { createIntegrationHarness } from './harness.js'

let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let manager: NonNullable<PayloadRequest['user']>
let metricId: DocId
const manage = vi.fn(({ req }: { req: PayloadRequest }) => req.user?.email === 'start-manager@example.test')
const flagPlacements = vi.fn<NonNullable<FlagPoint['placements']>>(async ({ arms }) => arms.map(arm => ({ arm, ok: true })))

beforeAll(async () => {
  harness = await createIntegrationHarness({ manage, puckCollections: ['start-pages'], collections: [{
    slug: 'start-pages', versions: { drafts: true }, access: { read: manage },
    fields: [{ name: 'title', type: 'text' }, { name: 'puckData', type: 'json' }],
  }] })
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

async function draft(slug: string, kind: 'block' | 'flag', placed = true, req?: PayloadRequest) {
  const { payload } = harness
  const experiment = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: slug, slug, kind, unitType: 'visitor', allocation: 70,
    ...(kind === 'flag' ? { flagPoint: 'cta', exposurePolicy: 'manual' } : { exposurePolicy: 'render' }),
    arms: [
      { key: 'control', kind: 'control', label: 'Original', weight: 50, ...(kind === 'block' ? { slot: 'control' } : {}) },
      { key: 'variantA', kind: 'variant', label: 'Variant A', weight: 50, ...(kind === 'block' ? { slot: 'variantA' } : { params: { title: 'Try it' } }) },
    ],
    metrics: { primary: metricId }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  if (kind === 'block' && placed) {
    await payload.create({ collection: 'start-pages', req, overrideAccess: true, data: {
      title: slug, _status: 'published', puckData: { root: { props: {} }, content: [{ type: 'ExperimentSlot', props: {
        id: `slot-${slug}`, experiment: { id: experiment.id, slug },
        control: [{ type: 'Text', props: { id: `original-${slug}`, text: 'Original' } }],
        variantA: [{ type: 'Text', props: { id: `variant-${slug}`, text: 'Variant' } }],
      } }] },
    } })
  }
  return { id: experiment.id, slug }
}

async function endpoint(action: 'start' | 'stop', id: DocId, user: PayloadRequest['user'] = manager) {
  const { payload } = harness
  const req = await createLocalReq({ user: user ?? undefined, req: { routeParams: { id: String(id) } } }, payload)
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
    startedAt: doc.startedAt, contentChanges: [], metricDefinitions: [expect.objectContaining({ metricId, role: 'primary' })] })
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

test.each(['block', 'flag'] as const)('starts a ready %s draft as a system call and matches the endpoint', async kind => {
  const system = await draft(`system-${kind}`, kind)
  const viaEndpoint = await draft(`endpoint-${kind}`, kind)
  const experiment = kind === 'block' ? { id: system.id } : { slug: system.slug }
  const expected = (await state()).revision + 1
  expect((await endpoint('start', system.id, null)).status).toBe(401)
  manage.mockClear()
  flagPlacements.mockClear()
  await expect(startExperiment(harness.payload, { experiment })).resolves.toEqual({ status: 'started', phase: 1, revision: expected })
  expect(manage).not.toHaveBeenCalled()
  if (kind === 'flag') expect(flagPlacements).toHaveBeenCalledWith({ experimentId: system.id, arms: ['control', 'variantA'], req: expect.objectContaining({ user: null }) })
  const started = await verifyStart(system, 1, expected)
  if (kind === 'flag') {
    await expect(startExperiment(harness.payload, { experiment: viaEndpoint })).resolves.toMatchObject({ status: 'refused', code: 'flag-point-busy' })
    expect((await state()).revision).toBe(expected)
    expect((await endpoint('stop', system.id)).status).toBe(200)
  }
  expect(started.manifestEntry).toEqual((await startViaEndpoint(viaEndpoint, 1)).manifestEntry)
})

test('returns the endpoint readiness refusal and leaves the experiment, phases and manifest intact', async () => {
  const experiment = await draft('missing-placement', 'block', false)
  const before = await state()
  const original = await read(experiment.id)
  const response = await endpoint('start', experiment.id)
  expect(response.status).toBe(422)
  const { errors }: ErrorEnvelope = await response.json()
  expect(errors[0]?.code).toBe('no-placements')
  await expect(startExperiment(harness.payload, { experiment })).resolves.toEqual({ status: 'refused', ...errors[0] })
  expect(await read(experiment.id)).toEqual(original)
  expect(await phases(experiment.id)).toEqual([])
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
  await expect(startExperiment(harness.payload, { experiment: { id: system.id } })).resolves.toEqual({ status: 'started', phase: 2, revision: expected })
  const restarted = await verifyStart(system, 2, expected)
  expect(restarted.seed).not.toBe(previous.seed)
  expect((await phases(system.id))[0]).toEqual(previous)
  expect(restarted.manifestEntry).toEqual((await startViaEndpoint(viaEndpoint, 2)).manifestEntry)
})

test('two concurrent calls create only one phase and only one revision', async () => {
  const experiment = await draft('concurrent-start', 'block')
  const id = typeof experiment.id === 'string' ? experiment.id.toUpperCase() : experiment.id
  const expected = (await state()).revision + 1
  const results = await Promise.all([
    startExperiment(harness.payload, { experiment: { id } }),
    startExperiment(harness.payload, { experiment: { slug: experiment.slug } }),
  ])
  expect(results.filter(result => result.status === 'started')).toEqual([{ status: 'started', phase: 1, revision: expected }])
  const refused = results.filter(result => result.status === 'refused')
  expect(refused).toHaveLength(1)
  expect(['invalid-status', 'stale-draft']).toContain(refused[0]?.code)
  await verifyStart(experiment, 1, expected)
})

test('refuses an open caller transaction and leaves it usable for commit', async () => {
  const { payload } = harness
  const req = await createLocalReq({ user: manager }, payload)
  const before = await state()
  expect(await initTransaction(req)).toBe(true)
  const transactionID = req.transactionID
  try {
    const experiment = await draft('inside-caller-transaction', 'block', true, req)
    await expect(startExperiment(payload, { experiment, req })).resolves.toMatchObject({ status: 'refused', code: 'transaction-open' })
    expect(req.transactionID).toBe(transactionID)
    expect(await state()).toEqual(before)
    await commitTransaction(req)
    expect(await read(experiment.id)).toMatchObject({ status: 'draft', phase: 0 })
    const expected = before.revision + 1
    await expect(startExperiment(payload, { experiment, req })).resolves.toEqual({ status: 'started', phase: 1, revision: expected })
    await verifyStart(experiment, 1, expected)
  } finally { await killTransaction(req) }
})
