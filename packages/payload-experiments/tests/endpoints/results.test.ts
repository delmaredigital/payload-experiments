import { afterEach, expect, test, vi } from 'vitest'
import { handleResults } from '../../src/endpoints/results.js'
import { buildEndpoints } from '../../src/endpoints/index.js'
import { resultsMetadata, newestSnapshotIds } from '../../src/db/snapshots.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'
import { sampleOptions } from '../collections/fixtures.js'
import type { Snapshot } from '../../src/types/snapshot.js'
import fixture from '../_fixtures/snapshots/T7.json'

vi.mock('../../src/db/snapshots.js', async original => ({ ...await original<object>(), resultsMetadata: vi.fn(), newestSnapshotIds: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const options = sampleOptions()
const phase = (n: number, phaseKind = 'test') => ({ id: n, experiment: 'exp', phase: n, phaseKind,
  startedAt: '2026-10-01T00:00:00Z', endedAt: null,
  arms: [{ key: 'control', label: 'Original', kind: 'control' }, { key: 'variantA', label: 'Short form', kind: 'variant' }],
  metricDefinitions: [{ metricId: 'primary', name: 'Signup', kind: 'binomial', role: 'primary', resolvedCap: null, historyUnits: 0, capNotice: 'no-history' }],
})
const snap = (id: number, round: number, computedAt: string) => ({ id, experiment: 'exp', phase: round, computedAt,
  snapshot: { ...fixture, phase: round, computedAt } as unknown as Snapshot })

test('returns phase summaries and null snapshot before first run, passes req and access posture', async () => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'running', snapshotId: null, winnerArm: null })
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const payload = fakePayload({ collections: { 'xp-phases': [{ ...phase(1), analysis: { plannedDurationDays: 28 } }] } })
  const req = fakeReq({ payload, routeParams: { id: 'exp' }, url: 'http://localhost/results' })
  const response = await handleResults(req, { options })
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).toMatchObject({ phases: [{ phase: 1, plannedDurationDays: 28, arms: [{ label: 'Original' }, { label: 'Short form' }], metrics: [{ capNotice: 'no-history' }] }], snapshot: null })
  expect(payload.calls.every(call => call.args.overrideAccess === false && call.args.req === req)).toBe(true)
})

test('a round goal says its direction only when less is better', async () => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'running', snapshotId: null, winnerArm: null })
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const frozen = phase(1)
  const payload = fakePayload({ collections: { 'xp-phases': [{ ...frozen, metricDefinitions: [
    { ...frozen.metricDefinitions[0], metricId: 'up', direction: 'increase' },
    { ...frozen.metricDefinitions[0], metricId: 'down', role: 'secondary', direction: 'decrease' },
  ] }] } })
  const response = await handleResults(fakeReq({ payload, routeParams: { id: 'exp' }, url: 'http://localhost/results' }), { options })
  const metrics = (await response.json()).phases[0].metrics as Array<Record<string, unknown>>
  expect(metrics.find(metric => metric.metricId === 'up')).not.toHaveProperty('direction')
  expect(metrics.find(metric => metric.metricId === 'down')?.direction).toBe('decrease')
})

test('clickGoal comes only from each frozen source, even when live goals have changed source', async () => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'running', snapshotId: null, winnerArm: null })
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const frozen = phase(1)
  const payload = fakePayload({ collections: {
    'xp-phases': [{ ...frozen, metricDefinitions: [
      { ...frozen.metricDefinitions[0], metricId: 'was-click', source: 'click:hero-cta' },
      { ...frozen.metricDefinitions[0], metricId: 'now-click', role: 'secondary', source: 'events:signup' },
    ] }],
    'xp-metrics': [
      { id: 'was-click', source: 'events:signup' },
      { id: 'now-click', source: 'click:hero-cta' },
    ],
  } })
  const response = await handleResults(fakeReq({ payload, routeParams: { id: 'exp' } }), { options })
  const body = await response.json()
  expect(body.phases[0].metrics[0]).toMatchObject({ metricId: 'was-click', clickGoal: true, browserWritable: true })
  expect(body.phases[0].metrics[1]).not.toHaveProperty('clickGoal')
  expect(body.phases[0].metrics.every((metric: Record<string, unknown>) => !Object.hasOwn(metric, 'source'))).toBe(true)
  expect(payload.calls.some(call => call.args.collection === 'xp-metrics')).toBe(false)
})

test('retains round goal reporting provenance and recognizes current browser-written sources', async () => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'running', snapshotId: null, winnerArm: null })
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const configs = [
    { source: 'events:previous', browserWritable: true },
    { source: 'events:signup', browserWritable: false },
    { source: 'binomial' },
  ]
  const payload = fakePayload({ collections: { 'xp-phases': configs.map((definition, index) => {
    const record = phase(index + 1)
    return { ...record, metricDefinitions: [{ ...record.metricDefinitions[0], ...definition }] }
  }) } })
  const response = await handleResults(fakeReq({ payload, routeParams: { id: 'exp' } }), { options })
  const body = await response.json()
  expect(body.phases.map((round: { metrics: Array<{ browserWritable?: true }> }) => round.metrics[0]?.browserWritable))
    .toEqual([true, true, undefined])
})

test('decided defaults to decision round, retains decision snapshot and offers selected round series', async () => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'decided', snapshotId: 1, winnerArm: 'variantA' })
  vi.mocked(newestSnapshotIds).mockResolvedValue([2, 3])
  const decision = snap(1, 1, '2026-10-02T00:00:00Z')
  decision.snapshot.exposures = { ...decision.snapshot.exposures, cohortExits: 2 }
  const latest = snap(2, 1, '2026-10-03T00:00:00Z')
  const { cohortExits: _legacyMissing, ...legacyExposures } = latest.snapshot.exposures
  const payload = fakePayload({ collections: { 'xp-phases': [phase(1), phase(2, 'rollout')], 'xp-results-snapshots': [
    decision, { ...latest, snapshot: { ...latest.snapshot, exposures: legacyExposures } }, snap(3, 2, '2026-10-04T00:00:00Z'),
  ] } })
  const invoke = (query = '') => handleResults(fakeReq({ payload, routeParams: { id: 'exp' }, url: `http://localhost/results${query}` }), { options })
  const response = await (await invoke()).json()
  expect(response.snapshot.phase).toBe(1)
  expect(response.snapshot.computedAt).toBe('2026-10-03T00:00:00Z')
  expect(response.decisionSnapshot.computedAt).toBe('2026-10-02T00:00:00Z')
  expect(response.decision).toEqual({ phase: 1, winnerArm: 'variantA' })
  expect(response.snapshot.exposures.cohortExits).toBe(0)
  expect(response.decisionSnapshot.exposures.cohortExits).toBe(2)
  const snapshotReads = payload.calls.filter(call => call.args.collection === 'xp-results-snapshots')
  expect(snapshotReads).toHaveLength(1)
  expect(snapshotReads[0]!.args).toMatchObject({ limit: 3, where: { id: { in: [2, 3, 1] } } })
  const series = await (await invoke('?phase=1&series=1')).json()
  expect([...new Set(series.series.map((point: { computedAt: string }) => point.computedAt))]).toEqual(['2026-10-02T00:00:00Z', '2026-10-03T00:00:00Z'])
  expect((await (await invoke('?phase=2')).json()).snapshot.phase).toBe(2)
  expect((await invoke('?phase=99')).status).toBe(404)
  expect(await (await invoke('?phase=-1')).json()).toMatchObject({ errors: [{ code: 'invalid-body' }] })
})

test('decision uses the decision snapshot phase even when a later test round is selected', async () => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'decided', snapshotId: 1, winnerArm: 'variantA' })
  vi.mocked(newestSnapshotIds).mockResolvedValue([2])
  const payload = fakePayload({ collections: { 'xp-phases': [phase(3), phase(2, 'rollout'), phase(1)],
    'xp-results-snapshots': [snap(1, 1, '2026-10-02T00:00:00Z'), snap(2, 3, '2026-10-04T00:00:00Z')] } })
  const response = await handleResults(fakeReq({ payload, routeParams: { id: 'exp' }, url: 'http://localhost/results?phase=3' }), { options })
  expect(await response.json()).toMatchObject({ snapshot: { phase: 3 }, decision: { phase: 1, winnerArm: 'variantA' } })
})

test.each([null, 99])('decision without an available decision snapshot (%s) uses the last test round', async snapshotId => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'decided', snapshotId, winnerArm: 'variantB' })
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const payload = fakePayload({ collections: { 'xp-phases': [phase(4, 'rollout'), phase(1), phase(3), phase(2, 'rollout')] } })
  const response = await handleResults(fakeReq({ payload, routeParams: { id: 'exp' }, url: 'http://localhost/results?phase=1' }), { options })
  const body = await response.json()
  expect(body.decision).toEqual({ phase: 3, winnerArm: 'variantB' })
  expect(body).not.toHaveProperty('decisionSnapshot')
})

test.each([null, ''])('no winner (%s) omits the decision key even with a decision snapshot', async winnerArm => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'running', snapshotId: 1, winnerArm })
  vi.mocked(newestSnapshotIds).mockResolvedValue([1])
  const payload = fakePayload({ collections: { 'xp-phases': [phase(1)], 'xp-results-snapshots': [snap(1, 1, '2026-10-02T00:00:00Z')] } })
  const response = await handleResults(fakeReq({ payload, routeParams: { id: 'exp' } }), { options })
  expect(await response.json()).not.toHaveProperty('decision')
})

test.each([{ records: [] }, { records: [phase(1, 'rollout')] }])('winner without a decision snapshot or test round omits the decision key ($records)', async ({ records }) => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Signup form', kind: 'flag', status: 'decided', snapshotId: null, winnerArm: 'variantA' })
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const payload = fakePayload({ collections: { 'xp-phases': records } })
  const response = await handleResults(fakeReq({ payload, routeParams: { id: 'exp' } }), { options })
  expect(await response.json()).not.toHaveProperty('decision')
})

test('a readResults-only caller gets exactly the allowed experiment identity and the decision', async () => {
  const readerOptions = sampleOptions()
  readerOptions.access = { manage: vi.fn(() => false), readResults: vi.fn(() => true) }
  const privateFields = { arms: [{ params: { value: 'private-arm-value' } }], targeting: [{ value: 'private-targeting-value' }],
    decision: { note: 'private-decision-note' }, seed: 'private-seed', notes: 'private-notes', slug: 'private-slug' }
  const metadata = { name: 'Signup form', kind: 'flag' as const, status: 'decided' as const, snapshotId: null, winnerArm: 'variantA', ...privateFields }
  vi.mocked(resultsMetadata).mockResolvedValue(metadata)
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const payload = fakePayload({ collections: { 'xp-phases': [phase(1), phase(2, 'rollout')], 'xp-experiments': [{ id: 'exp', ...metadata }] } })
  const req = fakeReq({ payload, user: { id: 'reader' }, routeParams: { id: 'exp' } })
  const endpoint = buildEndpoints({ options: readerOptions }).find(route => route.path === '/xp/experiments/:id/results')!
  const response = await endpoint.handler(req)
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body.experiment).toEqual({ name: 'Signup form', kind: 'flag', status: 'decided' })
  expect(Object.keys(body.experiment).sort()).toEqual(['kind', 'name', 'status'])
  expect(Object.keys(body).sort()).toEqual(['decision', 'experiment', 'phases', 'snapshot'])
  expect(body.decision).toEqual({ phase: 1, winnerArm: 'variantA' })
  // Phase summaries and the existing public decision are allowed; live document fields are not.
  const serialized = JSON.stringify(body)
  for (const value of ['private-arm-value', 'private-targeting-value', 'private-decision-note', 'private-seed', 'private-notes', 'private-slug']) {
    expect(serialized).not.toContain(value)
  }
  for (const field of ['targeting', 'seed', 'notes', 'slug', 'snapshotId', 'winnerArm']) expect(body.experiment).not.toHaveProperty(field)
  expect(readerOptions.access.readResults).toHaveBeenCalledWith({ req })
  expect(readerOptions.access.manage).not.toHaveBeenCalled()
  expect(payload.calls.every(call => call.args.collection !== 'xp-experiments' && call.args.overrideAccess === false && call.args.req === req)).toBe(true)
})

test('a null experiment name is returned as an empty string', async () => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: null, kind: 'block', status: 'draft', snapshotId: null, winnerArm: null })
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const response = await handleResults(fakeReq({ routeParams: { id: 'exp' } }), { options })
  expect(await response.json()).toEqual({ experiment: { name: '', kind: 'block', status: 'draft' }, phases: [], snapshot: null })
})

test('a forbidden caller receives the existing refusal without experiment metadata', async () => {
  const deniedOptions = sampleOptions()
  deniedOptions.access = { manage: vi.fn(() => false), readResults: vi.fn(() => false) }
  const payload = fakePayload()
  const req = fakeReq({ payload, user: { id: 'forbidden' }, routeParams: { id: 'exp' } })
  const endpoint = buildEndpoints({ options: deniedOptions }).find(route => route.path === '/xp/experiments/:id/results')!
  const response = await endpoint.handler(req)
  expect(response.status).toBe(403)
  const body = await response.json()
  expect(body).toEqual({ errors: [{ code: 'forbidden', message: 'Access denied' }] })
  expect(body).not.toHaveProperty('experiment')
  expect(resultsMetadata).not.toHaveBeenCalled()
  expect(newestSnapshotIds).not.toHaveBeenCalled()
  expect(payload.calls).toEqual([])
})

test.each(['', 'abc', '-1', '0', '1.2', '9007199254740992'])('ill-typed phase=%s is 400 invalid-body before database reads', async phase => {
  const response = await handleResults(fakeReq({ routeParams: { id: 'exp' }, url: `http://localhost/results?phase=${phase}` }), { options })
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ errors: [{ code: 'invalid-body' }] })
  expect(resultsMetadata).not.toHaveBeenCalled()
})

test('unknown experiment returns 404', async () => {
  vi.mocked(resultsMetadata).mockResolvedValue(null)
  expect((await handleResults(fakeReq({ routeParams: { id: 'missing' } }), { options })).status).toBe(404)
})

test.each([true, false])('results describe the audience from its frozen rule and source round (manager %s)', async manage => {
  vi.mocked(resultsMetadata).mockResolvedValue({ name: 'Checkout', kind: 'flag', status: 'running', snapshotId: null, winnerArm: null })
  vi.mocked(newestSnapshotIds).mockResolvedValue([])
  const source = phase(2)
  const payload = fakePayload({ collections: {
    'xp-experiments': [{ id: 'source', name: 'Earlier signup', arms: [{ key: 'variantA', label: 'Current label' }] }],
    'xp-phases': [
      { ...phase(1), targeting: [{ kind: 'cohort', experiment: 'source', phase: 2, arms: ['variantA'],
        goal: { metricId: 'primary', completed: true }, include: true, key: 'private-membership-key' }] },
      { ...source, id: 7, experiment: 'source' },
      { ...phase(3), id: 8, experiment: 'source', arms: [{ key: 'variantA', label: 'Newer label' }] },
    ],
  } })
  const req = fakeReq({ payload, user: { id: 1 }, routeParams: { id: 'exp' } })
  const response = await handleResults(req, { options: { ...options, access: { ...options.access, manage: () => manage } } })
  const body = await response.json()
  expect(body.phases[0].cohortSummaries).toEqual([`People who saw Short form in ${manage ? 'Earlier signup' : 'an earlier test'} (round 2) and completed Signup`])
  expect(JSON.stringify(body)).not.toContain('private-membership-key')
  expect(payload.calls.every(call => call.args.overrideAccess === false && call.args.req === req)).toBe(true)
  expect(payload.calls.some(call => call.args.collection === 'xp-experiments')).toBe(manage)
})
