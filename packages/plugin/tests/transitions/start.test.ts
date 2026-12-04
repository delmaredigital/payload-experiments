import { READINESS_COPY } from '../../src/testSurface/copy/readiness.js'
import { expect, test, vi } from 'vitest'
import { fakePayload } from '../_fakes/payload.js'
import { legacyStartedAt, pageArms, pageOccupancyDb } from '../_helpers/pageOccupancy.js'
import { fakeReq } from '../_fakes/req.js'
import { createFakeExecutor } from '../_fakes/executor.js'
import { sampleOptions } from '../collections/fixtures.js'
import { defaultArms } from '../../src/collections/experiments/armInvariants.js'
import { compileManifest, loadManifestInputs } from '../../src/manifest/compile.js'

function fixture(status = 'draft', layer = false) {
  const options = sampleOptions()
  const executor = createFakeExecutor()
  const payload = fakePayload({ executor, config: { custom: { xp: options } },
    overrides: { findGlobal: vi.fn(async () => ({ flagDefaults: {} })) },
    collections: {
      'xp-experiments': [{ id: 1, slug: 'hero', kind: 'code', status, unitType: 'visitor', arms: defaultArms('code'),
        allocation: 20, phase: status === 'draft' ? 0 : 1, seed: 'old|', updatedAt: 'v1', layerSlices: layer && status === 'running' ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19] : [],
        ...(layer ? { layer: 3 } : {}), exposurePolicy: 'manual', metrics: { primary: 2 },
        targeting: [{ attribute: 'country', op: 'eq', value: 'US' }], analysis: { plannedDurationDays: 14, reachPerDay: 100, cuped: 'auto' } }],
      'xp-metrics': [{ id: 2, source: 'binomial', name: 'Signups', direction: 'increase', attributionWindowHours: 168 }, { id: 4, source: 'revenue', name: 'Gifts', attributionWindowHours: 24 }],
      'xp-layers': [{ id: 3, slug: 'home', unitType: 'visitor' }],
      'xp-phases': status === 'draft' ? [] : [{ id: 9, experiment: 1, phase: 1, phaseKind: 'test', seed: 'old|', arms: defaultArms('code'), allocation: 20, targeting: [], metricDefinitions: [{ id: 2, metricId: 2, role: 'primary' }] }],
    },
  })
  let revision = 8
  const manifests: unknown[] = []
  const occupancy: Array<{ id: number; name: string; status?: string; startedAt?: string; arms: import('../../src/types/contracts.js').Arm[] }> = []
  executor.query = async <R>(text: string, params: unknown[] = []) => {
    executor.calls.push({ text, params })
    let rows: unknown[] = []
    let rowCount = 1
    if (text.includes('JOIN LATERAL')) rows = occupancy
    if (text.includes(' AS slices,')) rows = payload.documents['xp-experiments']!.filter(doc => doc.layer === params[0] && ['running', 'decided'].includes(String(doc.status))).map(doc => ({ ...doc, slices: doc.layerSlices }))
    if (text.includes('WHERE "flag_point" = $1')) rows = payload.documents['xp-experiments']!.filter(doc => doc.flagPoint === params[0] && ['running', 'paused', 'decided'].includes(String(doc.status)))
    if (text.includes('FOR SHARE')) rows = payload.documents['xp-metrics']!.filter(doc => (params[0] as unknown[]).includes(doc.id)).map(doc => ({ id: doc.id, slug: doc.slug, source: doc.source }))
    if (text.includes('txid_current()')) rows = [{ xid: '10' }]
    if (text.includes('txid_status(')) rows = [{ status: 'committed' }]
    if (text.includes('RETURNING "revision"')) rows = [{ revision: ++revision }]
    if (text.startsWith('SELECT "revision"')) rows = [{ revision, manifest: null, flagDefaults: {} }]
    if (text.includes('"manifest" =')) manifests.push(JSON.parse(params[0] as string))
    if (text.includes('coalesce("allocation_changes"')) {
      const phase = payload.documents['xp-phases']!.find(doc => doc.experiment === params[1] && doc.phase === params[2])
      if (!phase) rowCount = 0
      else phase.allocationChanges = [...(phase.allocationChanges as unknown[] ?? []), ...JSON.parse(params[0] as string)]
    }
    return { rows: rows as R[], rowCount }
  }
  const find = payload.find.bind(payload)
  vi.spyOn(payload, 'find').mockImplementation(async args => {
    const result = await find(args)
    if (args.depth === 1 && args.collection === 'xp-experiments') for (const doc of result.docs) if (doc.layer === 3) doc.layer = { id: 3, slug: 'home' }
    return result
  })
  const req = executor.withSession({ payload })
  const experiment = payload.documents['xp-experiments']![0]!
  return { options, payload, executor, req, experiment, manifests, occupancy }
}
import { start } from '../../src/transitions/start.js'
import { stop } from '../../src/transitions/stop.js'
import { cancelSchedule } from '../../src/transitions/cancelSchedule.js'

test.each([undefined, null])('blank tuning %s is frozen as 5000 without changing the experiment', async tuning => {
  const { req, options, payload, experiment } = fixture()
  const analysis = experiment.analysis as Record<string, unknown>
  if (tuning === null) analysis.sequentialTuningParameter = null
  const before = structuredClone(analysis)
  await start(req, { experimentId: 1, options })
  expect(payload.documents['xp-phases']![0]).toMatchObject({ analysis: { sequentialTuningParameter: 5000 } })
  expect(experiment.analysis).toEqual(before)
})

test('explicit tuning is frozen as 1234 without changing the experiment', async () => {
  const { req, options, payload, experiment } = fixture()
  ;(experiment.analysis as Record<string, unknown>).sequentialTuningParameter = 1234
  await start(req, { experimentId: 1, options })
  expect(payload.documents['xp-phases']![0]).toMatchObject({ analysis: { sequentialTuningParameter: 1234 } })
  expect(experiment.analysis).toMatchObject({ sequentialTuningParameter: 1234 })
})

test('restart from stopped freezes the live tuning without changing the previous round', async () => {
  const { req, options, payload, experiment } = fixture()
  await start(req, { experimentId: 1, options })
  await stop(req, { experimentId: 1 })
  ;(experiment.analysis as Record<string, unknown>).sequentialTuningParameter = 1234
  await start(req, { experimentId: 1, options })
  await stop(req, { experimentId: 1 })
  ;(experiment.analysis as Record<string, unknown>).sequentialTuningParameter = null
  await start(req, { experimentId: 1, options })
  expect(payload.documents['xp-phases']!.map(phase => phase.analysis)).toMatchObject([
    { sequentialTuningParameter: 5000 }, { sequentialTuningParameter: 1234 }, { sequentialTuningParameter: 5000 },
  ])
  expect(experiment.analysis).toMatchObject({ sequentialTuningParameter: null })
})

test('starts with frozen metrics and typed targeting; retyping the registry does not change the manifest', async () => {
  const { req, options, payload, manifests, executor } = fixture()
  const result = await start(req, { experimentId: 1, options })
  expect(result).toMatchObject({ doc: { status: 'running', phase: 1 }, revision: 9 })
  const phase = payload.documents['xp-phases']![0]!
  expect(phase).toMatchObject({ phaseKind: 'test', targeting: [{ attribute: 'country', op: 'eq', value: 'US', type: 'string' }],
    metricDefinitions: [{ id: 2, metricId: 2, role: 'primary', kind: 'binomial', resolvedCap: null, addedAt: result.doc.startedAt }], analysis: { alpha: 0.05, cuped: 'auto' } })
  expect(phase.seed).toMatch(/^[a-f0-9]{32}\|$/)
  expect(req.context).not.toHaveProperty('xpTransition')
  const inputs = await loadManifestInputs(req)
  expect(compileManifest(inputs, 9, { attributeKeys: { country: { type: 'number' } } })).toEqual(manifests[0])
  expect(executor.calls.filter(call => call.text.includes('advisory')).map(call => call.params)).toEqual([['1'], []])
  for (const call of payload.calls.filter(call => call.method === 'create' || call.method === 'update')) expect(call.args).toMatchObject({ req, overrideAccess: true })
})
test('two starts from stopped draw different seeds and advance the phase', async () => {
  const { req, options, payload, experiment } = fixture('stopped')
  const first = await start(req, { experimentId: 1, options })
  await stop(req, { experimentId: 1 })
  const second = await start(req, { experimentId: 1, options })
  expect(first.doc.seed).not.toBe(second.doc.seed)
  expect(second.doc.phase).toBe(3)
  expect(experiment.status).toBe('running')
  expect(payload.documents['xp-phases']).toHaveLength(3)
})
test('the first-start condition refuses a draft with a prior phase after taking the experiment lock', async () => {
  const { req, options, payload, experiment, executor } = fixture()
  experiment.phase = 1
  await expect(start(req, { experimentId: 1, options, onlyIfNeverStarted: true })).rejects.toMatchObject({
    code: 'first-start-only',
    message: 'Only a draft that has never started can start this way. The test is currently a draft.',
    detail: { status: 'draft', phase: 1 },
  })
  expect(executor.calls.filter(call => call.text.includes('advisory')).map(call => call.params)).toEqual([['1']])
  expect(payload.calls.filter(call => call.method === 'create' || call.method === 'update')).toEqual([])
})
test('layer start claims allocation free slices; stop frees them', async () => {
  const { req, options, experiment, executor } = fixture('draft', true)
  await start(req, { experimentId: 1, options })
  expect(experiment.layerSlices).toHaveLength(20)
  expect(new Set(experiment.layerSlices as number[]).size).toBe(20)
  expect(executor.calls.filter(call => call.text.includes('advisory')).map(call => call.params)).toEqual([['3'], ['1'], []])
  await stop(req, { experimentId: 1 })
  expect(experiment.layerSlices).toEqual([])
})
test('Start freezes the schedule and stores the same outer bounds on the experiment', async () => {
  const { req, options, experiment, payload } = fixture()
  const schedule = {
    startAt: new Date(Date.now() - 86_400_000).toISOString(),
    endAt: new Date(Date.now() + 86_400_000).toISOString(),
    timeZone: 'UTC', windows: [{ days: ['sat'], from: '09:00', to: '10:00' }],
  }
  experiment.schedule = schedule
  const { doc } = await start(req, { experimentId: 1, options })
  expect(doc).toMatchObject({ claimFrom: schedule.startAt, claimTo: schedule.endAt })
  expect(payload.documents['xp-phases']![0]).toMatchObject({ schedule })
})
test('Start opens a scheduled phase with its future go-live and claim start', async () => {
  const { req, options, experiment, payload } = fixture()
  const startAt = new Date(Date.now() + 86_400_000).toISOString()
  experiment.schedule = { timeZone: 'UTC', startAt }
  const result = await start(req, { experimentId: 1, options })
  expect(result.doc).toMatchObject({ status: 'running', startedAt: startAt, claimFrom: startAt, claimTo: null })
  expect(payload.documents['xp-phases']).toEqual([expect.objectContaining({ startedAt: startAt, schedule: { startAt, timeZone: 'UTC', windows: [] } })])
})

test('Cancel restores stopped settings and Start reuses the unopened round number with a fresh seed', async () => {
  const { req, options, experiment, payload } = fixture()
  Object.assign(experiment, { kind: 'flag', flagPoint: 'cta', arms: defaultArms('flag') })
  options.flagPoints![0]!.placements = async () => [{ arm: 'control', ok: true }, { arm: 'variantA', ok: true }]
  await start(req, { experimentId: 1, options })
  const stopped = await stop(req, { experimentId: 1 })
  const startAt = new Date(Date.now() + 86_400_000).toISOString()
  const endAt = new Date(Date.parse(startAt) + 86_400_000).toISOString()
  const schedule = { startAt, endAt, timeZone: null, windows: [{ days: ['sat'], from: '08:00', to: '12:00' }] }
  options.timeZone = 'America/New_York'
  experiment.schedule = schedule
  const arms = [
    { ...defaultArms('flag')[0], id: 'original', params: { title: 'Saved original' } },
    { ...defaultArms('flag')[1], id: 'variant', label: 'Edited variant', params: { title: 'Saved variant' } },
  ]
  experiment.arms = arms
  payload.findGlobal.mockResolvedValue({ flagDefaults: { cta: { params: { title: 'Current default' } } } })

  const scheduled = await start(req, { experimentId: 1, options, phase: 1 })
  expect(scheduled.doc).toMatchObject({ phase: 2, stoppedAt: null, schedule: { timeZone: options.timeZone },
    arms: [{ params: { title: 'Current default' } }, arms[1]] })
  const canceled = await cancelSchedule(req, 1, { phase: 2 })
  expect(canceled.doc).toMatchObject({ status: 'stopped', phase: 1, seed: stopped.doc.seed,
    startedAt: stopped.doc.startedAt, stoppedAt: stopped.doc.stoppedAt, arms, schedule })
  expect(payload.documents['xp-phases']!.map(phase => phase.phase)).toEqual([1])

  const restarted = await start(req, { experimentId: 1, options, phase: 1 })
  expect(restarted.doc).toMatchObject({ status: 'running', phase: 2, startedAt: startAt })
  expect(restarted.doc.seed).not.toBe(scheduled.doc.seed)
  expect(restarted.doc.seed).not.toBe(stopped.doc.seed)
  expect(payload.documents['xp-phases']!.map(phase => phase.phase)).toEqual([1, 2])
})

test('Start refuses to schedule a decided test', async () => {
  const { req, options, experiment, payload } = fixture('decided')
  experiment.schedule = { startAt: new Date(Date.now() + 86_400_000).toISOString(), timeZone: 'UTC' }
  await expect(start(req, { experimentId: 1, options, phase: 1 })).rejects.toMatchObject({ code: 'invalid-status', status: 409 })
  expect(experiment).toMatchObject({ status: 'decided', phase: 1, seed: 'old|' })
  expect(payload.documents['xp-phases']).toHaveLength(1)
})

test('Start saves the host time zone on both records when the draft inherits it', async () => {
  const { req, options, experiment, payload } = fixture()
  options.timeZone = 'America/New_York'
  const startAt = new Date(Date.now() + 86_400_000).toISOString()
  experiment.schedule = { startAt, timeZone: null }
  const { doc } = await start(req, { experimentId: 1, options })
  expect(doc.schedule).toMatchObject({ startAt, timeZone: options.timeZone })
  expect(payload.documents['xp-phases']![0]).toMatchObject({ schedule: { startAt, timeZone: options.timeZone, windows: [] } })
})

test.each([
  ['timeZone', { startAt: '2026-12-05T12:00:00Z' }],
  ['timeZone', { timeZone: 'Invalid/Zone', startAt: '2026-12-05T12:00:00Z' }],
  ['startAt', { timeZone: 'UTC', startAt: 'not a date' }],
  ['endAt', { timeZone: 'UTC', startAt: '2026-12-05T12:00:00Z', endAt: '2026-12-05T11:59:00Z' }],
  ['windows', { timeZone: 'UTC', windows: [{ days: [], from: '09:00', to: '12:00' }] }],
])('Start refuses invalid schedule.%s with field detail', async (field, schedule) => {
  const { req, options, experiment, payload } = fixture()
  vi.setSystemTime(new Date('2026-12-04T12:00:00Z'))
  try {
    experiment.schedule = schedule
    await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({
      code: 'schedule-invalid', status: 422, detail: { field: `schedule.${field}` },
    })
    expect(payload.documents['xp-phases']).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})
test('Start refuses an end time that passes while checking metric history', async () => {
  const { req, options, experiment, payload } = fixture()
  const now = new Date('2026-12-04T12:00:00Z')
  vi.setSystemTime(now)
  try {
    experiment.schedule = { timeZone: 'UTC', endAt: '2026-12-04T12:01:00Z' }
    experiment.metrics = { primary: 4 }
    options.metricSources!.find(source => source.kind === 'revenue')!.query = async () => {
      vi.setSystemTime(new Date('2026-12-04T12:02:00Z'))
      return []
    }
    await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'schedule-invalid', status: 422, detail: { field: 'schedule.endAt' } })
    expect(payload.documents['xp-phases']).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})
test.each([
  ['invalid-status', { status: 'decided' }], ['weights-total', { arms: [{ ...defaultArms('code')[0], weight: 1 }, defaultArms('code')[1]] }],
  ['control-count', { arms: [{ ...defaultArms('code')[1], weight: 100 }] }], ['control-first', { arms: defaultArms('code').reverse() }],
  ['no-planned-duration', { analysis: { reachPerDay: 100 } }], ['no-primary-metric', { metrics: {} }],
  ['no-reach-per-day', { analysis: { plannedDurationDays: 14 } }], ['page-no-targets', { kind: 'page' }],
  ['page-user-unit', { kind: 'page', unitType: 'user', arms: defaultArms('page').map(arm => ({ ...arm, pageTarget: `/${arm.key}` })) }],
  ['flag-no-point', { kind: 'flag' }], ['no-placements', { kind: 'block', arms: defaultArms('block') }],
  ['undeclared-targeting-key', { targeting: [{ attribute: 'unknown', op: 'eq', value: 'x' }] }],
])('first failing check %s is returned without opening a transaction', async (code, changes) => {
  const { req, options, experiment, executor } = fixture()
  Object.assign(experiment, changes)
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code })
  expect(executor.calls.every(call => call.text.includes('JOIN LATERAL'))).toBe(true)
})
test.each([
  { attribute: 'age', op: 'eq', value: 'wrong' }, { attribute: 'age', op: 'contains', value: 1 },
  { attribute: 'country', op: 'in', value: [] },
])('invalid typed rule %j is refused', async rule => {
  const { req, options, experiment } = fixture()
  experiment.targeting = [rule]
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'invalid-targeting-rule' })
})
test('unknown experiment is 404', async () => {
  const { req, options } = fixture()
  await expect(start(req, { experimentId: 999, options })).rejects.toMatchObject({ code: 'not-found', status: 404 })
})
test('history runs before locks; a changed updatedAt refuses stale-draft', async () => {
  const { req, options, experiment, executor, payload } = fixture()
  experiment.metrics = { primary: 4 }
  options.metricSources!.find(source => source.kind === 'revenue')!.query = async () => {
    expect(executor.calls).toEqual([])
    expect(req.context).not.toHaveProperty('xpTransition')
    experiment.updatedAt = 'v2'
    return []
  }
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'stale-draft', status: 409 })
  expect(payload.documents['xp-phases']).toEqual([])
})
test.each(['status', 'flag', 'layer'] as const)('rechecks %s conflicts after locks', async conflict => {
  const { req, options, experiment, executor, payload } = fixture('draft', conflict === 'layer')
  if (conflict === 'flag') {
    experiment.kind = 'flag'; experiment.flagPoint = 'cta'
    options.flagPoints![0]!.placements = async () => [{ arm: 'control', ok: true }, { arm: 'variantA', ok: true }]
  }
  const query = executor.query
  executor.query = async (text, params) => {
    if (text.includes("hashtext('xp:experiment')")) {
      if (conflict === 'status') experiment.status = 'running'
      else payload.documents['xp-experiments']!.push({ id: 8, name: 'Holiday test', startedAt: legacyStartedAt, status: 'running', flagPoint: 'cta', layer: 3, layerSlices: Array.from({ length: 90 }, (_, i) => i) })
    }
    return query(text, params)
  }
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject(conflict === 'status' ? { code: 'invalid-status' } : {
    code: 'occupied-in-range', status: 409,
    detail: { otherTestId: 8, otherTestName: 'Holiday test', from: legacyStartedAt, to: null },
  })
})
test('phase is built from the in-transaction read and effective flag defaults', async () => {
  const { req, options, experiment, payload, executor } = fixture()
  experiment.kind = 'flag'; experiment.flagPoint = 'cta'
  options.flagPoints![0]!.placements = async () => [{ arm: 'control', ok: true }, { arm: 'variantA', ok: true }]
  const query = executor.query
  executor.query = async (text, params) => {
    if (text.includes("hashtext('xp:experiment')")) {
      experiment.analysis = { plannedDurationDays: 30, reachPerDay: 50 }
      payload.findGlobal.mockResolvedValue({ flagDefaults: { cta: { params: { title: 'Current' } } } })
    }
    return query(text, params)
  }
  await start(req, { experimentId: 1, options })
  expect(payload.documents['xp-phases']![0]).toMatchObject({ analysis: { plannedDurationDays: 30 }, arms: [{ params: { title: 'Current' } }, expect.anything()] })
})
test('missing cap history is a detail note and does not prevent starting', async () => {
  const { req, options, experiment } = fixture()
  experiment.metrics = { primary: 4 }
  options.metricSources!.find(source => source.kind === 'revenue')!.query = async () => { throw new Error('offline') }
  const result = await start(req, { experimentId: 1, options })
  expect(result).toMatchObject({ doc: { status: 'running' }, detail: [{ metricId: 4, message: expect.any(String) }] })
})

test('manager field access does not strip the frozen analysis method or leak hidden fields in the response', async () => {
  const { req, options, experiment, payload } = fixture()
  options.access.admin = () => false
  experiment.analysis = { method: 'bayesian', plannedDurationDays: 14, reachPerDay: 100, cuped: 'auto' }
  const find = vi.mocked(payload.find).getMockImplementation()!
  vi.mocked(payload.find).mockImplementation(async args => {
    const result = await find(args)
    if (args.collection === 'xp-experiments' && args.overrideAccess === false) {
      for (const doc of result.docs) {
        delete doc.kind
        if (doc.analysis) delete (doc.analysis as Record<string, unknown>).method
      }
    }
    return result
  })
  const result = await start(req, { experimentId: 1, options })
  expect(result.doc).not.toHaveProperty('kind')
  expect(result.doc.analysis).not.toHaveProperty('method')
  expect(payload.documents['xp-phases']![0]).toMatchObject({ analysis: {
    method: 'bayesian', alpha: 0.05, cupedLookbackDays: 14, minSampleSizes: { 2: 150 },
    guardrailThresholds: {}, bayesian: { ctw: 0.95, risk: 0.0125 },
  } })
})


import { preflightData, unpublishedPageTargets } from '../../src/transitions/preflightData.js'
function pageFixture() {
  const f = fixture()
  const arms: import('../../src/types/contracts.js').Arm[] = defaultArms('page').map((arm, index) => ({ ...arm, pageTarget: index ? '/variant' : '/original' }))
  f.payload.documents.pages = [{ id: 10, slug: 'original', title: 'Original', _status: 'published' }, { id: 11, slug: 'variant', title: 'Variant', _status: 'draft' }]
  const experiment = Object.assign(f.experiment, { kind: 'page', arms })
  return { ...f, experiment }
}
test('page lookups stop after the first collection reports a published page', async () => {
  const { options, req, experiment } = pageFixture()
  const first = vi.fn(async (path: string) => ({ id: path, published: true }))
  const second = vi.fn(async () => null)
  options.pages = { collections: [
    { slug: 'first', pathOf: () => null, findByPath: first },
    { slug: 'second', pathOf: () => null, findByPath: second },
  ] }
  expect(await unpublishedPageTargets(req, options, experiment)).toEqual([])
  expect(first.mock.calls.map(call => call[0])).toEqual(['/original', '/original', '/variant'])
  expect(second).not.toHaveBeenCalled()
})
test('a throwing page collection is logged and the next collection can report it published', async () => {
  const { options, req, experiment, payload } = pageFixture()
  const first = vi.fn(async () => { throw new Error('secret-value') })
  const second = vi.fn(async (path: string) => ({ id: path, published: true }))
  options.pages = { collections: [
    { slug: 'first', pathOf: () => null, findByPath: first },
    { slug: 'second', pathOf: () => null, findByPath: second },
  ] }
  expect(await unpublishedPageTargets(req, options, experiment)).toEqual([])
  expect(first).toHaveBeenCalledTimes(1)
  expect(second.mock.calls.map(call => call[0])).toEqual(['/original', '/original', '/variant'])
  expect(payload.logs).toHaveLength(1)
  expect(JSON.stringify(payload.logs)).not.toContain('secret-value')
})
test('page arms are looked up concurrently and unpublished targets retain arm order', async () => {
  const { options, req, experiment } = pageFixture()
  const finish = new Map<string, (page: null) => void>()
  const findByPath = vi.fn((path: string) => new Promise<null>(resolve => { finish.set(path, resolve) }))
  options.pages = { collections: [{ slug: 'pages', pathOf: () => null, findByPath }] }
  const pending = unpublishedPageTargets(req, options, experiment)
  await Promise.resolve()
  try {
    expect(findByPath.mock.calls.map(call => call[0])).toEqual(['/original', '/variant'])
  } finally {
    finish.get('/variant')?.(null)
    finish.get('/original')?.(null)
  }
  expect(await pending).toEqual(['/original', '/variant'])
})
test.each(['missing', 'draft', 'throws'] as const)('unpublished page target (%s) refuses both preflight and start', async mode => {
  const { options, req, experiment, executor, payload } = pageFixture()
  const findByPath = vi.fn(async (path: string, _req: import('payload').PayloadRequest) => {
    if (path === '/original') return { id: 10, published: true }
    if (mode === 'throws') throw new Error('secret-value')
    return mode === 'missing' ? null : { id: 11, published: false }
  })
  options.pages = { collections: [{ slug: 'pages', pathOf: doc => `/${doc.slug}`, findByPath }] }
  const result = await preflightData(req, { experimentId: 1, options })
  expect(result!.checks).toContainEqual({ code: 'page-target-unpublished', ok: false, detail: '/variant' })
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'page-target-unpublished', message: "/variant isn't a published page yet. Publish it, or choose another page." })
  expect(findByPath.mock.calls.map(call => call[0])).toEqual(['/original', '/variant', '/original', '/variant', '/original', '/variant'])
  for (const call of findByPath.mock.calls) expect(call[1]).toBe(req)
  expect(experiment.status).toBe('draft')
  expect(executor.calls).toHaveLength(3)
  expect(executor.calls.every(call => call.text.includes('JOIN LATERAL'))).toBe(true)
  expect(JSON.stringify(payload.logs)).not.toContain('secret-value')
})
test('published targets start; holdouts are not looked up, multiple collections resolve paths', async () => {
  const { options, req, experiment } = pageFixture()
  const arms = experiment.arms as import('../../src/types/contracts.js').Arm[]
  arms.forEach(arm => { arm.weight = 45 })
  arms.push({ key: 'holdout', label: 'Holdout', kind: 'holdout', weight: 10, pageTarget: '/unused' })
  const seenTransaction: boolean[] = []
  const findByPath = vi.fn(async (path: string, seen?: import('payload').PayloadRequest) => {
    seenTransaction.push(seen?.transactionID != null)
    return { id: path, published: true }
  })
  options.pages = { collections: [
    { slug: 'articles', pathOf: () => null, findByPath: async () => null },
    { slug: 'pages', pathOf: doc => `/${doc.slug}`, findByPath },
  ] }
  expect((await start(req, { experimentId: 1, options })).doc.status).toBe('running')
  // Preflight, then again under the page-path locks on a detached request (CORE-54).
  expect(findByPath.mock.calls.map(call => call[0])).toEqual(['/original', '/original', '/variant', '/original', '/original', '/variant'])
  // The recheck ran with the transaction id detached, and it is restored afterwards.
  expect(seenTransaction).toEqual([true, true, true, false, false, false])
})
test('Start refuses a page unpublished while it waited on the page-path lock', async () => {
  const { options, req, experiment } = pageFixture()
  let calls = 0
  // Published at preflight, gone once the locks are held (a delete committed meanwhile).
  const findByPath = vi.fn(async (path: string) => (++calls > 2 && path === '/variant') ? null : { id: path, published: true })
  options.pages = { collections: [{ slug: 'pages', pathOf: doc => `/${doc.slug}`, findByPath }] }
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'page-target-unpublished' })
  expect(experiment.status).toBe('draft')
})
test('without pages, preflight warns without refusing and start preserves existing behaviour', async () => {
  const { options, req } = pageFixture()
  const result = await preflightData(req, { experimentId: 1, options })
  expect(result!.checks).toContainEqual({ code: 'page-targets-unchecked', ok: true, warning: true })
  expect(result!.checks.every(check => check.ok)).toBe(true)
  expect((await start(req, { experimentId: 1, options })).doc.status).toBe('running')
})

test('Start locks every frozen goal in sorted order after advisory locks and before writing the phase', async () => {
  const { req, options, experiment, executor, payload } = fixture()
  experiment.metrics = { primary: 4, secondary: [2], guardrails: [4] }
  const query = executor.query
  executor.query = async (text, params) => {
    if (text.includes('FOR SHARE')) {
      expect(req.context.xpTransition).toBe(true)
      expect(await req.transactionID).toBeDefined()
      expect(executor.calls.some(call => call.text.includes("hashtext('xp:experiment')"))).toBe(true)
      expect(payload.documents['xp-phases']).toEqual([])
      expect(params).toEqual([[2, 4]])
    }
    return query(text, params)
  }
  await start(req, { experimentId: 1, options })
  expect(executor.calls.filter(call => call.text.includes('FOR SHARE'))).toHaveLength(1)
})

test('Start refuses a goal deleted after preflight without freezing its definition', async () => {
  const { req, options, executor, payload } = fixture()
  const query = executor.query
  executor.query = async (text, params) => text.includes('FOR SHARE') ? { rows: [], rowCount: 0 } : query(text, params)
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'stale-draft', status: 409 })
  expect(payload.documents['xp-phases']).toEqual([])
})

test.each(['slug', 'source'])('Start refuses a goal whose %s changed before the freeze lock', async field => {
  const { req, options, executor, payload } = fixture()
  const query = executor.query
  executor.query = async (text, params) => {
    if (text.includes('FOR SHARE')) payload.documents['xp-metrics']![0]![field] = 'changed'
    return query(text, params)
  }
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'stale-draft', status: 409 })
  expect(payload.documents['xp-phases']).toEqual([])
})

test.each([['running', 0], ['running', 1], ['decided', 0], ['decided', 1]] as const)('a %s page test blocks sharing arm %s in preflight and Start', async (status, peerArm) => {
  for (const shared of ['/original', '/variant']) {
    const { options, req, payload, executor, occupancy } = pageFixture()
    occupancy.push({ id: 8, name: 'Holiday test', status, startedAt: legacyStartedAt,
      arms: defaultArms('page').map((arm, index) => ({ ...arm, pageTarget: index === peerArm ? shared + '/' : '/elsewhere' })) })
    const expected = { code: 'page-in-use', ok: false, detail: { paths: [shared], occupancy: {
      otherTestId: 8, otherTestName: 'Holiday test', from: legacyStartedAt, to: null, place: 'page',
    } } }
    expect((await preflightData(req, { experimentId: 1, options }))!.checks).toContainEqual(expected)
    await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({
      code: 'occupied-in-range', status: 409,
      detail: { otherTestId: 8, otherTestName: 'Holiday test', from: legacyStartedAt, to: null },
      message: /^Holiday test uses this page from /,
    })
    expect(executor.calls.filter(call => call.text.includes('JOIN LATERAL'))).toHaveLength(2)
    expect(payload.documents['xp-phases']).toEqual([])
  }
})

test.each([
  ['page', 'draft'], ['page', 'stopped'], ['page', 'archived'],
  ['block', 'running'], ['block', 'decided'], ['flag', 'running'], ['flag', 'decided'], ['code', 'running'],
])('a %s test in %s does not occupy page targets', async (kind, status) => {
  const { options, req, payload, experiment } = pageFixture()
  const arms = defaultArms('page').map(arm => ({ ...arm, pageTarget: '/original/' }))
  payload.documents['xp-experiments']!.push({ ...experiment, id: 8, slug: 'other', kind, status, arms })
  payload.documents['xp-phases']!.push({ id: 9, experiment: 8, phase: 1, phaseKind: 'test', seed: 'old|', arms, allocation: 100, targeting: [] })
  expect((await start(req, { experimentId: 1, options })).doc.status).toBe('running')
})

test.each(['running', 'decided'])('Start rechecks %s page conflicts after sorted path locks and before any phase write', async status => {
  const { options, req, payload, executor, experiment, occupancy } = pageFixture()
  experiment.layer = 3
  experiment.arms = defaultArms('page').map((arm, index) => ({ ...arm, pageTarget: index ? '/a/' : '/z/' }))
  const query = executor.query
  executor.query = async (text, params) => {
    if (text.includes("hashtext('xp:pagepath')") && params?.[0] === '/z') {
      occupancy.push({ id: 8, name: 'Holiday test', status, startedAt: legacyStartedAt,
        arms: [{ ...defaultArms('page')[0]!, pageTarget: '/z///' }] })
    }
    return query(text, params)
  }
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'occupied-in-range', detail: { otherTestId: 8 } })
  expect(executor.calls.filter(call => call.text.includes('advisory')).map(call => call.params)).toEqual([['3'], ['1'], ['/a'], ['/z']])
  expect(payload.documents['xp-phases']).toEqual([])
  expect(executor.calls.filter(call => call.text.includes('JOIN LATERAL'))).toHaveLength(1)
  expect(payload.calls.filter(call => call.args.collection === 'xp-experiments' && JSON.stringify(call.args.where).includes('kind'))).toEqual([])
})

test('a stopped page test can start a new round using its own previous pages', async () => {
  const { options, req, experiment } = pageFixture()
  experiment.status = 'stopped'
  experiment.phase = 1
  expect((await start(req, { experimentId: 1, options })).doc).toMatchObject({ status: 'running', phase: 2 })
})


test.each([false, true])('a decided peer occupies frozen /x and leaves edited /y free (rollout=%s)', async rollout => {
  const database = await pageOccupancyDb()
  try {
    const frozen = pageArms('/x')
    await database.addTest(8, 'decided', '/y', [
      { phase: 1, kind: 'test', arms: frozen },
      ...(rollout ? [{ phase: 2, kind: 'rollout' as const, arms: [frozen[1]!] }] : []),
    ])
    for (const path of ['/x', '/y']) {
      const { options, req, executor, experiment, payload } = pageFixture()
      experiment.arms = pageArms(path)
      payload.documents['xp-experiments']!.push({ id: 8, slug: 'peer', kind: 'page', status: 'decided',
        unitType: 'visitor', exposurePolicy: 'pageview', phase: 1, decision: { winnerArm: 'variantA' }, arms: pageArms('/y') })
      payload.documents['xp-phases']!.push({ id: 9, experiment: 8, phase: 1, phaseKind: 'test', seed: 'peer|', arms: frozen, allocation: 100, targeting: [] })
      // Exercise the real occupancy SQL while keeping transition writes and locks fake.
      const query = executor.query
      executor.query = async (text, params) => text.includes('JOIN LATERAL') ? database.exec.query(text, params) : query(text, params)
      if (path === '/x') {
        await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({
          code: 'occupied-in-range', detail: { otherTestId: 8, from: legacyStartedAt, to: null },
        })
        expect(experiment.status).toBe('draft')
      } else {
        await expect(start(req, { experimentId: 1, options })).resolves.toMatchObject({ doc: { status: 'running' } })
      }
    }
  } finally { await database.close() }
}, 60_000)

test.each([
  ['/x', {}, 'refused'],                                           // the archived Original's path is rewritten to the winner
  ['/x/variant', {}, 'allowed'],                                   // the winner's own path is not rewritten
  ['/x', { pagesReleasedAt: '2026-11-03T00:00:00Z' }, 'allowed'],  // Release pages frees it
  ['/x', { discardedAt: '2026-11-03T00:00:00Z' }, 'allowed'],      // so does a discard
] as const)('a new test on %s next to an archived peer (%j) is %s', async (path, decision, outcome) => {
  const database = await pageOccupancyDb()
  try {
    await database.addTest(8, 'archived', '/x', [{ phase: 1, kind: 'test', arms: pageArms('/x') }], 'page', { winnerArm: 'variantA', ...decision })
    const { options, req, executor, experiment } = pageFixture()
    experiment.arms = pageArms(path).map((arm, index) => index ? { ...arm, pageTarget: `${path}-other` } : arm)
    const query = executor.query
    executor.query = async (text, params) => text.includes('JOIN LATERAL') ? database.exec.query(text, params) : query(text, params)
    if (outcome === 'refused') {
      await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'occupied-in-range', detail: { otherTestId: 8 } })
    } else {
      await expect(start(req, { experimentId: 1, options })).resolves.toMatchObject({ doc: { status: 'running' } })
    }
  } finally { await database.close() }
}, 60_000)

test.each(['findByPath', 'contentOf'] as const)('a throwing %s comparison preserves preflight, Start and Tests home readiness', async failure => {
  const f = fixture()
  Object.assign(f.payload.db, { defaultIDType: 'number' })
  Object.assign(f.experiment, { kind: 'page', exposurePolicy: 'pageview', pageCollection: 'pages', arms: defaultArms('page').map((arm, i) => ({ ...arm, pageTarget: i ? '/version' : '/original' })) })
  const lookup = vi.fn(async (path: string) => {
    if (failure === 'findByPath') throw new Error('host lookup failed')
    return { id: path === '/original' ? 10 : 11, published: true }
  })
  f.options.pages = { collections: [{ slug: 'pages', pathOf: () => null, findByPath: lookup,
    contentOf: () => { throw new Error('host content failed') } }] }
  f.payload.documents.pages = [{ id: 10, title: 'Original' }, { id: 11, title: 'Version' }]
  Object.assign(f.payload.db, { findOne: vi.fn(async () => ({ _status: 'published', layout: [] })) })
  const { handlePreflight } = await import('../../src/endpoints/preflight.js')
  f.req.routeParams = { id: '1' }
  const preflight = await handlePreflight(f.req, { options: f.options })
  expect(preflight.status).toBe(200)
  const checks = (await preflight.json()).checks
  expect(checks.some((check: { code: string }) => check.code === 'version-identical')).toBe(false)
  if (failure === 'findByPath') expect(checks).toContainEqual(expect.objectContaining({ code: 'page-target-unpublished', ok: false }))
  const { handleSummary } = await import('../../src/endpoints/summary.js')
  Object.assign(f.req, { url: 'https://host/api/xp/experiments/summary?ids=1' })
  const home = await (await handleSummary(f.req, { options: f.options })).json()
  expect(home['1'].ready).toBe(failure !== 'findByPath')
  if (failure === 'findByPath') {
    expect(home['1'].next.code).toBe('page-target-unpublished')
    await expect(start(f.req, { experimentId: 1, options: f.options })).rejects.toMatchObject({ code: 'page-target-unpublished', status: 422 })
  } else {
    await expect(start(f.req, { experimentId: 1, options: f.options })).resolves.toMatchObject({ doc: { status: 'running' } })
  }
  expect(f.payload.logs.some(log => log.args.includes('Experiment version comparison failed'))).toBe(true)
})

test('preflight page placements treat a failed title read as unavailable', async () => {
  const f = fixture()
  Object.assign(f.payload.db, { defaultIDType: 'number' })
  Object.assign(f.experiment, { kind: 'page', exposurePolicy: 'pageview', arms: defaultArms('page').map((arm, i) => ({ ...arm, pageTarget: i ? '/version' : '/original' })) })
  f.options.pages = { collections: [{ slug: 'pages', pathOf: () => null, findByPath: async () => ({ id: 10, published: true }) }] }
  const read = f.payload.findByID.bind(f.payload)
  vi.spyOn(f.payload, 'findByID').mockImplementation(async args => {
    if (args.collection === 'pages') throw new Error('page title lookup failed')
    return read(args)
  })
  const { handlePreflight } = await import('../../src/endpoints/preflight.js')
  f.req.routeParams = { id: '1' }
  const response = await handlePreflight(f.req, { options: f.options })
  expect(response.status).toBe(200)
  expect((await response.json()).pagePlacements).toEqual([
    { arm: 'control', path: '/original', collection: 'pages', id: null, published: false },
    { arm: 'variantA', path: '/version', collection: 'pages', id: null, published: false },
  ])
})

function blockFixture() {
  const f = fixture()
  Object.assign(f.experiment, { kind: 'block', exposurePolicy: 'render', arms: defaultArms('block') })
  f.options.blocks = { collections: [{ slug: 'pages', field: 'layout' }] }
  f.options.pages = { collections: [{ slug: 'pages', pathOf: doc => `/${doc.slug}`, findByPath: async () => null }] }
  const layout = [{ blockType: 'xpExperiment', experiment: 'hero', slots: [
    { slot: 'control', blocks: [{ blockType: 'text' }] }, { slot: 'variantA', blocks: [{ blockType: 'text' }] },
  ] }]
  f.payload.documents.pages = [{ id: 10, title: 'Landing', slug: 'landing', _status: 'published', layout, secret: { doc: 'private host value' } }]
  return f
}

// Measured below 100 ms locally; each cap leaves CI headroom.
test.each(['placement-unpublished', 'duplicate-version-row', 'empty-slot'])('preflight and Start %s bodies contain only placement identifiers', async code => {
  const f = blockFixture(), page = f.payload.documents.pages![0]!
  const layout = page.layout as Array<{ slots: Array<{ slot: string; blocks: unknown[] }> }>
  if (code === 'placement-unpublished') page._status = 'draft'
  if (code === 'duplicate-version-row') layout[0]!.slots.push(structuredClone(layout[0]!.slots[0]!))
  if (code === 'empty-slot') layout[0]!.slots[1]!.blocks = []
  Object.assign(f.payload.db, { defaultIDType: 'number' })
  f.req.routeParams = { id: '1' }; f.req.data = {}
  const { handlePreflight } = await import('../../src/endpoints/preflight.js')
  const { handleStart } = await import('../../src/endpoints/transitions.js')
  const review = await handlePreflight(f.req, { options: f.options })
  const refusal = await handleStart(f.req, { options: f.options })
  const bodies = [await review.json(), await refusal.json()]
  expect(refusal.status).toBe(422)
  expect(bodies[1]).toMatchObject({ errors: [{ code, detail: [{ collection: 'pages', id: 10, title: 'Landing' }] }] })
  if (code === 'empty-slot') {
    const { READINESS } = await import('../../src/testSurface/surface/readiness/readiness.model.js')
    expect(READINESS['empty-slot'].next(bodies[1].errors[0].detail, { arms: defaultArms('block'), unitType: 'visitor' })).toBe('Add content for Variant A on the page.')
  }
  function assertNoDoc(value: unknown) {
    if (!value || typeof value !== 'object') return
    expect(Object.keys(value)).not.toContain('doc')
    for (const item of Object.values(value)) assertNoDoc(item)
  }
  for (const body of bodies) { assertNoDoc(JSON.parse(JSON.stringify(body))); expect(JSON.stringify(body)).not.toContain('private host value') }
}, 5000)

test('Start itself refuses interacting-tests found after its experiment lock', async () => {
  const f = blockFixture(), query = f.executor.query
  f.executor.query = async (text, params) => {
    if (text.includes("hashtext('xp:experiment')")) f.occupancy.push({ id: 2, slug: 'page-test', name: 'Page test', status: 'running', kind: 'page', arms: pageArms('/landing') } as never)
    return query(text, params)
  }
  await expect(start(f.req, { experimentId: 1, options: f.options })).rejects.toMatchObject({ code: 'interacting-tests', status: 409 })
  expect(f.payload.documents['xp-phases']).toEqual([])
}, 5000)

test('Start itself refuses placements-changed after a new placement appears during lock acquisition', async () => {
  const f = blockFixture(), query = f.executor.query
  f.executor.query = async (text, params) => {
    if (text.includes("hashtext('xp:pagepath')")) f.payload.documents.pages!.push({ ...structuredClone(f.payload.documents.pages![0]!), id: 11, slug: 'new-placement' })
    return query(text, params)
  }
  await expect(start(f.req, { experimentId: 1, options: f.options })).rejects.toMatchObject({ code: 'placements-changed', status: 409 })
  expect(f.payload.documents['xp-phases']).toEqual([])
}, 5000)

test('click primary starts for signed-in users and freezes a binomial increase metric without a cap', async () => {
  const f = fixture()
  f.experiment.unitType = 'user'
  Object.assign(f.payload.documents['xp-metrics']![0]!, { source: 'click:join', slug: 'join', direction: 'increase', capping: { type: 'absolute', value: 5 } })
  await start(f.req, { experimentId: 1, options: f.options })
  expect(f.payload.documents['xp-phases']![0]!.metricDefinitions).toEqual([expect.objectContaining({ source: 'click:join', role: 'primary', kind: 'binomial', direction: 'increase', resolvedCap: null, capping: null, browserWritable: true })])
})
test('Start rechecks click primary fairness after locks using detached published reads', async () => {
  const f = fixture()
  f.experiment.kind = 'page'; f.experiment.exposurePolicy = 'pageview'; f.experiment.targeting = []
  f.experiment.pageCollection = 'pages'
  f.experiment.arms = defaultArms('page').map((arm, i) => ({ ...arm, pageTarget: i ? '/b' : '/a' }))
  Object.assign(f.payload.documents['xp-metrics']![0]!, { source: 'click:join', slug: 'join' })
  f.options.pages = { collections: [{ slug: 'pages', pathOf: d => String(d.path), findByPath: async path => ({ id: path === '/a' ? 7 : 8, published: true }), contentOf: d => d.layout }] }
  Object.assign(f.payload.config, { collections: [{ slug: 'pages', versions: { drafts: true } }] })
  Object.assign(f.payload.db, { findOne: vi.fn(async ({ where }: { where: { id: { equals: number } } }) => {
    const locked = f.executor.calls.some(call => call.text.includes("hashtext('xp:pagepath')"))
    expect(f.req.transactionID).toBeUndefined()
    return { id: where.id.equals, _status: 'published', path: where.id.equals === 7 ? '/a' : '/b', layout: locked && where.id.equals === 8 ? [] : [{ xpGoal: 'join' }] }
  }) })
  await expect(start(f.req, { experimentId: 1, options: f.options })).rejects.toMatchObject({ code: 'goal-in-some-versions' })
  expect(f.payload.documents['xp-phases']).toEqual([])
})


test.each(['primary', 'guardrail'] as const)('Start judges readable arms after locks with an unchecked page for a %s goal', async role => {
  for (const disagree of [true, false]) {
    const f = fixture()
    Object.assign(f.experiment, { kind: 'page', exposurePolicy: 'pageview', pageCollection: 'pages', targeting: [],
      metrics: role === 'primary' ? { primary: 2 } : { primary: 4, guardrails: [2] },
      arms: [...defaultArms('page').map((arm, i) => ({ ...arm, weight: i ? 33 : 34, pageTarget: i ? '/b' : '/a' })),
        { key: 'variantB', kind: 'variant', label: 'B', weight: 33, pageTarget: '/unreadable' }] })
    Object.assign(f.payload.documents['xp-metrics']![0]!, { source: 'click:join', slug: 'join' })
    f.options.pages = { collections: [{ slug: 'pages', pathOf: d => String(d.path), findByPath: async path => ({ id: path === '/a' ? 7 : path === '/b' ? 8 : 9, published: true }), contentOf: d => d.layout }] }
    Object.assign(f.payload.config, { collections: [{ slug: 'pages', versions: { drafts: true } }] })
    Object.assign(f.payload.db, { findOne: vi.fn(async ({ where }: { where: { id: { equals: number } } }) => {
      const id = where.id.equals
      const locked = f.executor.calls.some(call => call.text.includes("hashtext('xp:pagepath')"))
      expect(f.req.transactionID).toBeUndefined()
      return id === 9 ? null : { id, _status: 'published', path: id === 7 ? '/a' : '/b', layout: locked && disagree && id === 8 ? [] : [{ xpGoal: 'join' }] }
    }) })
    if (disagree) {
      await expect(start(f.req, { experimentId: 1, options: f.options })).rejects.toMatchObject({ code: 'goal-in-some-versions' })
      expect(f.payload.documents['xp-phases']).toEqual([])
    } else {
      await expect(start(f.req, { experimentId: 1, options: f.options })).resolves.toMatchObject({ doc: { status: 'running' } })
    }
  }
}, 5_000) // Measured 2 ms locally; cap exceeds 3×.
test('same-address refusal uses shared copy with display labels and keeps arm keys in detail', async () => {
  const { refuse } = await import('../../src/transitions/start.js')
  const detail = { arm: 'variantA', otherArm: 'control', path: '/about' }
  expect(() => refuse('version-same-address', detail)).toThrow('Variant A has the same address (/about) as Original. Choose a different page.')
  try { refuse('version-same-address', detail) } catch (error) {
    expect(error).toMatchObject({ code: 'version-same-address', detail })
  }
})

test.each([false, true])('removed stopped block refuses preflight and Start (removed after preflight=%s)', async afterPreflight => {
  const f = blockFixture()
  Object.assign(f.experiment, { status: 'stopped', phase: 1 })
  if (afterPreflight) {
    const query = f.executor.query
    f.executor.query = async (text, params) => {
      if (text.includes("hashtext('xp:experiment')")) f.payload.documents.pages = []
      return query(text, params)
    }
  } else {
    f.payload.documents.pages = []
    const result = await preflightData(f.req, { experimentId: 1, options: f.options })
    expect(result!.checks).toContainEqual({ code: 'placement-removed', ok: false })
    expect(result!.checks).toContainEqual({ code: 'no-placements', ok: true })
  }
  await expect(start(f.req, { experimentId: 1, options: f.options })).rejects.toMatchObject({ code: 'placement-removed', status: 422, message: READINESS_COPY.placementRemoved })
  expect(f.experiment).toMatchObject({ status: 'stopped', phase: 1 })
  expect(f.payload.calls.filter(call => call.method !== 'find')).toEqual([])
  expect(f.executor.calls.some(call => call.text.includes('RETURNING "revision"'))).toBe(false)
  if (afterPreflight) expect(f.payload.dbCalls.some(call => call.method === 'rollbackTransaction')).toBe(true)
}, 5_000) // Measured max 0.411 ms locally; cap exceeds 3×.

test('Start rescans after a removal that wins E, so its pre-lock placement cannot start the test', async () => {
  const { pageGuardBeforeChange } = await import('../../src/hooks/pageGuard.js')
  const f = fixture()
  Object.assign(f.experiment, { kind: 'block', exposurePolicy: 'render', arms: defaultArms('block') })
  f.options.puck = { enabled: true, collections: ['pages'] }
  const collection = { slug: 'pages', versions: { drafts: true }, fields: [] }
  f.payload.config.collections = [collection as unknown as import('payload').SanitizedCollectionConfig]
  const published = { id: 5, _status: 'published', puckData: { content: [{ type: 'ExperimentSlot', props: {
    experiment: { id: 1, slug: 'hero' }, control: [{}], variantA: [{}],
  } }] } }
  f.payload.documents.pages = [published]
  Object.assign(f.payload.db, { findOne: vi.fn(async () => published) })
  const removalReq = f.executor.withSession({ payload: f.payload, transactionID: 'removal-transaction' })
  const query = f.executor.query.bind(f.executor)
  let removalCommitted = false
  const order: string[] = []
  f.executor.query = async <R>(text: string, params: unknown[] = []) => {
    if (text.includes("hashtext('xp:experiment')") && !removalCommitted) {
      // Start already did its preflight. Mock removal winning the shared E
      // before Start's lock is granted, and holding it through the page commit.
      removalCommitted = true
      await pageGuardBeforeChange({ req: removalReq, collection, originalDoc: published, operation: 'update', data: { puckData: { content: [] }, _status: 'published' } } as never)
      published.puckData.content = []
      order.push('removal committed')
    }
    if (text.includes("hashtext('xp:experiment')")) order.push('E')
    if (text.includes('current_setting')) return { rows: [{ timeout: '0' }] as R[], rowCount: 1 }
    if (text.includes('ANY($1::text[])') || text.includes('LEFT JOIN LATERAL')) {
      f.executor.calls.push({ text, params })
      return { rows: [{ ...f.experiment, arms: f.experiment.arms, placementDocs: null }] as R[], rowCount: 1 }
    }
    return query<R>(text, params)
  }
  await expect(start(f.req, { experimentId: 1, options: f.options })).rejects.toMatchObject({ code: 'no-placements' })
  expect(order).toEqual(['E', 'removal committed', 'E'])
  expect(f.experiment.status).toBe('draft')
  expect(f.payload.documents['xp-phases']).toEqual([])
})


test.each([false, true])('Start and its locked rescan record published placements (localization=%s)', async localized => {
  const f = fixture()
  Object.assign(f.experiment, { kind: 'block', arms: defaultArms('block'), exposurePolicy: 'render' })
  f.options.puck = { enabled: true, collections: ['pages'] }
  const content = { content: [{ type: 'ExperimentSlot', props: { experiment: { slug: 'hero' }, control: [{}], variantA: [{ different: true }] } }] }
  f.payload.documents.pages = [{ id: 10, _status: 'published', puckData: localized ? { en: { content: [] }, fr: content } : content }]
  f.payload.config.collections = [{ slug: 'pages', fields: [{ name: 'puckData', type: 'json', localized }], versions: { drafts: true } }] as never
  if (localized) Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en', label: 'English' }, { code: 'fr', label: { en: 'French', fr: 'Français' } }] } })
  const find = vi.mocked(f.payload.find).getMockImplementation()!
  vi.spyOn(f.payload, 'find').mockImplementation(async args => {
    const result = await find(args)
    if (args.collection === 'pages' && (args.req as import('payload').PayloadRequest | undefined)?.locale !== 'all' && f.payload.config.localization) result.docs = result.docs.map(doc => ({ ...doc, puckData: (doc.puckData as Record<string, unknown>)[(args.req as import('payload').PayloadRequest | undefined)?.locale || 'en'] }))
    return result
  })
  f.req.locale = 'en'; f.req.fallbackLocale = false
  const preflight = await preflightData(f.req, { experimentId: 1, options: f.options })
  expect(preflight!.checks.find(check => check.code === 'no-placements')).toEqual({ code: 'no-placements', ok: true })
  expect(preflight!.placements).toHaveLength(1)
  if (localized) expect(preflight!.placements[0]).toMatchObject({ locales: ['French'] })
  if (localized) {
    const raw = f.payload.documents.pages![0]!.puckData as Record<string, unknown>
    raw.en = content
    const bilingual = await preflightData(f.req, { experimentId: 1, options: f.options })
    expect(bilingual!.placements).toHaveLength(1)
    expect(bilingual!.placements[0]).toMatchObject({ allLocales: true, slotCount: 1 })
    raw.en = { content: [] }
  }
  const scanOffset = vi.mocked(f.payload.find).mock.calls.length
  await start(f.req, { experimentId: 1, options: f.options })
  const scans = vi.mocked(f.payload.find).mock.calls.slice(scanOffset).map(([args]) => args).filter(args => args.collection === 'pages')
  if (!localized) {
    for (const args of scans) { expect(args).not.toHaveProperty('locale'); expect(args).not.toHaveProperty('fallbackLocale') }
    expect(scans.map(args => [args.collection, args.draft, args.page])).toEqual([['pages', false, 1], ['pages', true, 1], ['pages', false, 1], ['pages', true, 1]])
  }
  expect(f.payload.documents['xp-phases']![0]!.placementDocs).toEqual([{ collection: 'pages', id: 10 }])
})


test('Start names both tests when nesting appears only in the locked rescan', async () => {
  const f = blockFixture(), query = f.executor.query
  Object.assign(f.experiment, { name: 'Headline test' })
  f.options.puck = { enabled: true, collections: ['pages'] }
  f.options.blocks = undefined
  const inner = { type: 'ExperimentSlot', props: { id: 'inner-late', experiment: { id: 1, slug: 'hero' },
    control: [{ type: 'Text', props: { id: 'original-late' } }], variantA: [{ type: 'Text', props: { id: 'variant-late' } }] } }
  f.payload.documents.pages![0]!.puckData = { root: { props: {} }, content: [inner] }
  f.payload.documents['xp-experiments']!.push({ ...structuredClone(f.experiment), id: 2, slug: 'container-test', name: 'Layout test' })
  f.executor.query = async (text, params) => {
    if (text.includes("hashtext('xp:experiment')")) f.payload.documents.pages![0]!.puckData = { root: { props: {} }, content: [{
      type: 'ExperimentSlot', props: { id: 'outer-late', experiment: { id: 2, slug: 'container-test' }, control: [inner] },
    }] }
    return query(text, params)
  }
  await expect(start(f.req, { experimentId: 1, options: f.options })).rejects.toMatchObject({ code: 'nested-tests',
    message: "On Landing: “Headline test” is inside a version of “Layout test”. A test can't go inside another test's version. Move “Headline test” out of that version before you start either test." })
  expect(f.payload.documents['xp-phases']).toEqual([])
}, 5000)

function cohortFixture() {
  const context = fixture()
  const { options, payload, experiment, executor } = context
  options.cohorts = { proxyLookup: true }
  experiment.targeting = [{ attribute: 'country', op: 'eq', value: 'US' },
    { kind: 'cohort', sourceExperiment: 7, arms: ['variantA', 'control'], include: true }]
  payload.documents['xp-experiments']!.push({ id: '7', status: 'stopped', kind: 'code', slug: 'earlier' })
  const existing = executor.query
  executor.query = async <R>(sql: string, params: unknown[] = []) => {
    const original = await existing<R>(sql, params)
    let rows: unknown[] | undefined
    if (sql.includes('AS "unitType"')) rows = [{ unitType: 'visitor', phase: { phaseKind: 'test', experiment: 7, phase: 3,
      startedAt: '2026-10-30T06:00:00Z', arms: defaultArms('code') } }]
    if (sql.includes('AS present')) rows = [{ present: true }]
    if (sql.includes('current_setting(\'statement_timeout\')')) rows = [{ timeout: '10s' }]
    if (sql.includes('AS key') && sql.includes('xp_cohorts')) rows = [{ closed: true, members: 19 }]
    return rows ? { rows: rows as R[], rowCount: rows.length } : original
  }
  return context
}

test('Start freezes latest test round and reuses a closed registry row, publishing the cohort in the manifest', async () => {
  const { req, payload, options, manifests, executor } = cohortFixture()
  const restRequest = Object.assign(new Request('https://example.test/api/xp/experiments/1/start', {
    method: 'POST', headers: { 'X-Manager-Scope': 'site' },
  }), { payload, context: req.context, user: req.user, transactionID: req.transactionID }) as unknown as typeof req
  await start(restRequest, { experimentId: 1, options })
  const sourceRead = payload.calls.find(call => call.method === 'find' && JSON.stringify(call.args.where) === '{"id":{"equals":"7"}}')
  expect(sourceRead?.args.overrideAccess).toBe(false)
  const readReq = sourceRead?.args.req as typeof req
  expect(readReq.headers.get('X-Manager-Scope')).toBe('site')
  expect(readReq.transactionID).toBeUndefined()
  expect(payload.documents['xp-phases']![0]).toMatchObject({ targeting: [
    { attribute: 'country', type: 'string' },
    { kind: 'cohort', experiment: '7', phase: 3, arms: ['control', 'variantA'], include: true, key: expect.stringMatching(/^[a-f0-9]{16}$/) },
  ] })
  const frozen = payload.documents['xp-phases']![0]!.targeting as Array<{ key?: string }>
  expect(manifests[0]).toMatchObject({ experiments: [{
    slug: 'hero', targeting: [{ attribute: 'country', op: 'eq', type: 'string', value: 'US' }],
    cohorts: [{ key: frozen[1]!.key, include: true, sourceClosedAt: null }],
  }] })
  const sql = executor.calls.map(call => call.text)
  expect(sql.filter(text => text.includes("hashtext('xp:cohort')"))).toHaveLength(1)
  expect(sql.some(text => text.includes('INSERT INTO "xp_cohort_members"'))).toBe(false)
  expect(executor.calls).toContainEqual(expect.objectContaining({ params: ['10s'] }))
})

test('Start refuses a cohort if the proxy lookup has not been declared', async () => {
  const { req, options } = cohortFixture()
  delete options.cohorts
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'cohort-lookup-missing', status: 422 })
})

test('scheduling builds a live cohort before publishing the future round', async () => {
  const { req, options, payload, experiment, executor } = cohortFixture()
  const startAt = new Date(Date.now() + 86_400_000).toISOString()
  experiment.schedule = { timeZone: 'UTC', startAt }
  const query = executor.query
  executor.query = async <R>(text: string, params?: unknown[]) => {
    const result = await query<R>(text, params)
    if (text.includes('AS key') && text.includes('xp_cohorts')) return { rows: [], rowCount: 0 }
    if (text.includes('AS member_count')) return { rows: [{ member_count: 19 }] as R[], rowCount: 1 }
    return result
  }

  const result = await start(req, { experimentId: 1, options })
  expect(result.doc).toMatchObject({ status: 'running', startedAt: startAt, claimFrom: startAt })
  const registry = executor.calls.find(call => call.text.includes('INSERT INTO "xp_cohorts"'))!
  expect(registry.params).toEqual([expect.stringMatching(/^[a-f0-9]{16}$/), expect.any(String), false, 19, expect.any(String)])
  expect(payload.documents['xp-phases']![0]).toMatchObject({
    startedAt: startAt, schedule: { startAt }, targeting: [expect.anything(), { key: registry.params[0], phase: 3 }],
  })
  const locks = executor.calls.filter(call => call.text.includes('pg_advisory_xact_lock')).map(call => call.text.match(/xp:[a-z-]+/)?.[0])
  expect(locks).toEqual(['xp:experiment', 'xp:cohort-erasure', 'xp:cohort', 'xp:state'])
  expect(executor.calls.indexOf(registry)).toBeLessThan(executor.calls.findIndex(call => call.text.includes("hashtext('xp:state')")))
})

test('Start maps a cancelled cohort statement to a conflict before writing the phase', async () => {
  const { req, options, payload, executor } = cohortFixture()
  const query = executor.query
  executor.query = async <R>(text: string, params?: unknown[]) => {
    if (text.includes("hashtext('xp:cohort')")) throw Object.assign(new Error('statement timed out'), { code: '57014' })
    return query<R>(text, params)
  }
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code: 'cohort-build-timeout', status: 409 })
  expect(payload.documents['xp-phases']).toEqual([])
})

test.each(['cohort-source-invalid', 'cohort-cycle', 'cohort-source-open'] as const)('Start refuses %s before creating a round', async code => {
  const { req, options, payload, experiment, executor } = cohortFixture()
  if (code === 'cohort-source-invalid') payload.documents['xp-experiments']!.pop()
  if (code === 'cohort-source-open') Object.assign((experiment.targeting as Record<string, unknown>[])[1]!, {
    goalMetric: 2, goalCompleted: 'notCompleted',
  })
  const query = executor.query
  executor.query = async <R>(text: string, params?: unknown[]) => {
    const result = await query<R>(text, params)
    if (code === 'cohort-cycle' && text.includes('AS source')) return { rows: [{ source: '1' }] as R[], rowCount: 1 }
    if (code === 'cohort-source-open' && text.includes('AS "unitType"')) {
      Object.assign((result.rows[0] as { phase: object }).phase, { metricDefinitions: [{ metricId: 2 }] })
    }
    return result
  }
  await expect(start(req, { experimentId: 1, options })).rejects.toMatchObject({ code, status: 422 })
  expect(payload.documents['xp-phases']).toEqual([])
})
