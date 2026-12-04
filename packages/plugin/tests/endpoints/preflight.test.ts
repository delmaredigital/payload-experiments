import { Forbidden, sanitizeLocales, type PayloadRequest } from 'payload'
import { afterEach, expect, test, vi } from 'vitest'
import { handlePreflight } from '../../src/endpoints/preflight.js'
import { buildEndpoints } from '../../src/endpoints/index.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'
import { sampleOptions } from '../collections/fixtures.js'
import { defaultArms } from '../../src/collections/experiments/armInvariants.js'
import type { PreflightResult } from '../../src/types/endpoints.js'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

function setup(kind: 'flag' | 'code' = 'code') {
  const options = sampleOptions()
  const payload = fakePayload({ overrides: { findGlobal: vi.fn(async () => ({ flagDefaults: {} })) }, collections: {
    'xp-experiments': [{ id: 'one', slug: 'hero', status: 'draft', kind, unitType: 'visitor', allocation: 100, flagPoint: 'cta', arms: defaultArms(kind),
      exposurePolicy: 'manual', analysis: { plannedDurationDays: 14, reachPerDay: 100 }, metrics: { primary: 2 } }],
    'xp-metrics': [{ id: 2, source: 'binomial' }],
  } })
  const req = fakeReq({ payload, user: { id: 1 }, routeParams: { id: 'one' } })
  return { options, payload, req }
}

const pausedAt = '2026-12-12T15:00:00.000Z'
const actorId = 'opaque-staff-id'
function pauseSetup(useAsTitle?: string) {
  const fixture = setup()
  Object.assign(fixture.payload.config, { admin: { user: 'staff' }, collections: [{ slug: 'staff', admin: { useAsTitle } }] })
  Object.assign(fixture.payload.documents['xp-experiments']![0]!, { status: 'paused', pausedAt, pausedBy: actorId })
  fixture.payload.documents.staff = [{ id: actorId, name: ' Morgan Lee ', email: 'morgan@example.test' }]
  return fixture
}

test.each([
  ['name', 'name', 'Morgan Lee'],
  [undefined, 'email', 'morgan@example.test'],
  ['id', 'email', 'morgan@example.test'],
] as const)('preflight resolves the pause using useAsTitle=%s', async (useAsTitle, field, name) => {
  const { options, payload, req } = pauseSetup(useAsTitle)
  const readUser = vi.spyOn(req.payload, 'findByID')
  const response = await handlePreflight(req, { options })
  const answer = await response.json() as PreflightResult
  expect(response.status).toBe(200)
  expect(answer.pauseAttribution).toEqual({ name, pausedAt })
  expect(JSON.stringify(answer)).not.toContain(actorId)
  expect(readUser).toHaveBeenCalledExactlyOnceWith({ collection: 'staff', id: actorId, req, overrideAccess: false, depth: 0, select: { [field]: true }, disableErrors: true })
  expect(payload.calls.filter(call => call.args.collection === 'staff')).toHaveLength(1)
})

test('preflight passes a numeric host ID to the collection read rules', async () => {
  const { options, payload, req } = pauseSetup('name')
  Object.assign(payload.db, { defaultIDType: 'number' })
  // This host uses text experiment IDs and numeric user IDs.
  Object.assign(payload, { collections: { 'xp-experiments': { customIDType: 'text' } } })
  payload.documents['xp-experiments']![0]!.pausedBy = '42'
  payload.documents.staff![0]!.id = 42
  const answer = await (await handlePreflight(req, { options })).json() as PreflightResult
  expect(answer.pauseAttribution).toEqual({ name: 'Morgan Lee', pausedAt })
  expect(payload.calls.find(call => call.args.collection === 'staff')?.args.id).toBe(42)
})

test('preflight skips the lookup on a same-pause revalidation and looks up a new pause', async () => {
  const { options, payload } = pauseSetup('name')
  const req = fakeReq({ payload, user: { id: 1 }, routeParams: { id: 'one' }, url: `https://example.test/preflight?seenPause=${encodeURIComponent(pausedAt)}` })
  const readUser = vi.spyOn(req.payload, 'findByID')
  const refresh = await (await handlePreflight(req, { options })).json() as PreflightResult
  expect(refresh.document).toMatchObject({ status: 'paused', pausedAt })
  expect(refresh.pauseLookupSkipped).toBe(true)
  expect(refresh).not.toHaveProperty('pauseAttribution')
  expect(readUser).not.toHaveBeenCalled()

  const newPause = '2026-12-13T15:00:00.000Z'
  payload.documents['xp-experiments']![0]!.pausedAt = newPause
  const next = await (await handlePreflight(req, { options })).json() as PreflightResult
  expect(next.pauseAttribution).toEqual({ name: 'Morgan Lee', pausedAt: newPause })
  expect(readUser).toHaveBeenCalledOnce()
})

test.each(['refused', 'missing', 'field withheld'] as const)('preflight omits pause attribution when the user read is %s', async reason => {
  const { options, payload, req } = pauseSetup('name')
  const readUser = vi.spyOn(req.payload, 'findByID')
  if (reason === 'refused') readUser.mockRejectedValueOnce(new Forbidden())
  if (reason === 'missing') payload.documents.staff = []
  if (reason === 'field withheld') delete payload.documents.staff![0]!.name
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  const answer = await response.json()
  expect(answer).not.toHaveProperty('pauseAttribution')
  expect(JSON.stringify(answer)).not.toContain(actorId)
  expect(readUser).toHaveBeenCalledOnce()
})

test.each(['draft', 'running', 'stopped', 'decided', 'archived'] as const)('a %s test never attempts a host user read', async status => {
  const { options, payload, req } = pauseSetup('name')
  payload.documents['xp-experiments']![0]!.status = status
  const readUser = vi.spyOn(req.payload, 'findByID')
  const answer = await (await handlePreflight(req, { options })).json()
  expect(answer).not.toHaveProperty('pauseAttribution')
  expect(readUser).not.toHaveBeenCalled()
  expect(payload.calls.some(call => call.args.collection === 'staff')).toBe(false)
})

test('one list request batches distinct paused actors by id and returns only readable names', async () => {
  const { options, payload, req } = pauseSetup('name')
  payload.documents.staff!.push({ id: 'missing-title', email: 'private@example.test' }, { id: 'running-actor', name: 'Do not look up' })
  payload.documents['xp-experiments']!.push(
    { id: 'two', status: 'paused', pausedAt, pausedBy: actorId },
    { id: 'three', status: 'paused', pausedAt, pausedBy: 'missing-title' },
    { id: 'four', status: 'running', pausedAt, pausedBy: 'running-actor' },
  )
  const route = buildEndpoints({ options }).find(route => route.path === '/xp/experiments/paused-by')!
  const response = await route.handler(req)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const attribution = { name: 'Morgan Lee', pausedAt }
  expect(await response.json()).toEqual({ one: attribution, two: attribution })
  expect(payload.calls.filter(call => call.args.collection === 'staff')).toEqual([{ method: 'find', args: {
    collection: 'staff', req, overrideAccess: false, depth: 0, select: { name: true }, pagination: false, limit: 0,
    where: { id: { in: [actorId, 'missing-title'] } },
  } }])
})
test('GET preflight has the frozen shape, does not cache, and performs no writes', async () => {
  const { options, payload, req } = setup()
  const route = buildEndpoints({ options }).find(route => route.path === '/xp/experiments/:id/preflight')!
  expect(route.method).toBe('get')
  const response = await route.handler(req)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const body = await response.json() as PreflightResult
  expect(Object.keys(body).sort()).toEqual(['baseline', 'checks', 'document', 'estimate', 'placements', 'trafficPerDay'])
  expect(body.checks.every(check => check.ok)).toBe(true)
  expect(body.baseline).toEqual({ metricId: 2, value: 0, days: 28 })
  expect(body.trafficPerDay).toBe(100)
  expect(body.estimate).toBeNull()
  expect(body.placements).toEqual([])
  expect(payload.calls.every(call => call.method === 'find' && call.args.overrideAccess === false && call.args.req === req)).toBe(true)
  expect(payload.dbCalls).toEqual([])
})
test('unknown id returns a 404 not-found envelope', async () => {
  const { options, req } = setup()
  req.routeParams = { id: 'missing' }
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ errors: [{ code: 'not-found', message: 'Experiment not found' }] })
})

test.each(['primary', 'secondary', 'guardrails'] as const)('preflight and start refuse a removed %s metric source before writing', async role => {
  const { options, req, payload } = setup()
  payload.documents['xp-metrics']!.push({ id: 3, source: 'removed' })
  payload.documents['xp-experiments']![0]!.metrics = role === 'primary' ? { primary: 3 } : { primary: 2, [role]: [3] }
  const response = await handlePreflight(req, { options })
  const body = await response.json() as PreflightResult
  expect(body.checks.find(check => !check.ok)).toEqual({ code: 'unknown-metric-source', ok: false, detail: [{ id: 3, source: 'removed' }] })
  const { start } = await import('../../src/transitions/start.js')
  await expect(start(req, { experimentId: 'one', options })).rejects.toMatchObject({ code: 'unknown-metric-source', status: 422 })
  expect(payload.calls.every(call => call.method === 'find')).toBe(true)
  expect(payload.dbCalls).toEqual([])
})
test('a throwing host placement hook returns a failed check with detail, not 500', async () => {
  const { options, req } = setup('flag')
  options.flagPoints![0]!.placements = async () => { throw new Error('Content adapter unavailable') }
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  expect((await response.json()).checks).toContainEqual({ code: 'flag-placement-missing', ok: false, detail: 'placements-failed' })
})
test.each([null, undefined, {}, 'invalid', 42, [null], [{ ok: true }]])('a non-array placement result (%j) reports a failed check instead of 500', async value => {
  const { options, req } = setup('flag')
  options.flagPoints![0]!.placements = vi.fn().mockResolvedValue(value)
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  const body = await response.json() as PreflightResult
  expect(body.checks).toContainEqual({ code: 'flag-placement-missing', ok: false, detail: 'placements-failed' })
  expect(body.placements).toEqual([])
})
test.each([null, undefined])('a synchronously returned %j placement result preserves the invalid-result detail', async value => {
  const { options, req } = setup('flag')
  options.flagPoints![0]!.placements = vi.fn().mockReturnValue(value)
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  expect((await response.json() as PreflightResult).checks).toContainEqual({ code: 'flag-placement-missing', ok: false, detail: 'placements-failed' })
})
test('flag preflight with a holdout passes when host content covers the non-holdout arms', async () => {
  const { options, req, payload } = setup('flag')
  payload.documents['xp-experiments']![0]!.arms = [
    ...defaultArms('flag').map(arm => ({ ...arm, weight: 45 })),
    { key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 10 },
  ]
  const placements = vi.fn(async () => [{ arm: 'control', ok: true }, { arm: 'variantA', ok: true }])
  options.flagPoints![0]!.placements = placements
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  expect(placements).toHaveBeenCalledWith({ experimentId: 'one', arms: ['control', 'variantA'], req })
  expect((await response.json() as PreflightResult).checks.every(check => check.ok)).toBe(true)
})
test('host missing-arm rows remain visible to the Review tab', async () => {
  const { options, req } = setup('flag')
  options.flagPoints![0]!.placements = async () => [{ arm: 'control', ok: true }, { arm: 'variantA', ok: false, detail: 'No published ask' }]
  const response = await handlePreflight(req, { options })
  const body = await response.json() as PreflightResult
  expect(body.checks).toContainEqual(expect.objectContaining({ code: 'flag-placement-missing', ok: false }))
  expect(body.placements).toContainEqual({ collection: 'cta', id: 'variantA', title: 'variantA', ok: false, detail: 'No published ask' })
})
test('block read failure reports a failed placement check', async () => {
  const { options, req, payload } = setup()
  payload.documents['xp-experiments']![0]!.kind = 'block'
  options.puck = { enabled: true, collections: ['pages'] }
  const original = payload.find
  vi.spyOn(payload, 'find').mockImplementation(async args => {
    if (args.collection === 'pages') throw new Error('Page read denied')
    return original(args)
  })
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  expect((await response.json()).checks).toContainEqual({ code: 'no-placements', ok: false, detail: 'placements-failed' })
})

test.each([
  [{ attribute: 'undeclared', op: 'eq', value: 'US' }, 'undeclared-targeting-key'],
  [{ attribute: 'age', op: 'eq', value: 'wrong' }, 'invalid-targeting-rule'],
  [{ attribute: 'country', op: 'in', value: [] }, 'invalid-targeting-rule'],
  [{ attribute: 'age', op: 'contains', value: 2 }, 'invalid-targeting-rule'],
] as const)('preflight and start agree on targeting refusal %j', async (rule, code) => {
  const { options, req, payload } = setup()
  payload.documents['xp-experiments']![0]!.targeting = [rule]
  const response = await handlePreflight(req, { options })
  const body = await response.json() as PreflightResult
  expect(body.checks.find(check => !check.ok)?.code).toBe(code)
  const { start } = await import('../../src/transitions/start.js')
  await expect(start(req, { experimentId: 'one', options })).rejects.toMatchObject({ code })
  expect(body.checks).not.toContainEqual(expect.objectContaining({ code: 'invalid-body' }))
})

function blockSetup() {
  const { options, payload, req } = setup()
  const experiment = payload.documents['xp-experiments']![0]!
  Object.assign(experiment, { kind: 'block', arms: defaultArms('block'), exposurePolicy: 'render' })
  options.puck = { enabled: true, collections: ['pages'] }
  payload.documents.pages = [{ id: 10, title: 'Landing', slug: 'landing', _status: 'published', puckData: { content: [{
    type: 'ExperimentSlot', props: { experiment: { slug: 'hero' }, control: [{}], variantA: [{}, {}] },
  }] } }, { id: 11, title: 'Draft landing', slug: 'draft-only', _status: 'draft', puckData: { content: [{
    type: 'ExperimentSlot', props: { experiment: { slug: 'hero' }, control: [{}], variantA: [] },
  }] } }]
  return { options, payload, req }
}

test('block preflight resolves host URLs with publication state and carries every slot count', async () => {
  const { options, req } = blockSetup()
  const previewUrl = vi.fn(({ id }) => `/page/${id}`)
  const editorUrl = vi.fn(({ id, draft }) => `/editor/${id}?draft=${draft}`)
  options.admin = { previewUrl, editorUrl }
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  const body = await response.json() as PreflightResult
  expect(body.placements).toEqual([
    { collection: 'pages', id: 10, title: 'Landing', detail: 'Published', ok: true, url: '/page/10', editorUrl: '/editor/10?draft=false', slots: { control: 1, variantA: 2, variantB: 0, variantC: 0 } },
    { collection: 'pages', id: 11, title: 'Draft landing', detail: 'Draft', ok: false, url: '/page/11', editorUrl: '/editor/11?draft=true', slots: { control: 1, variantA: 0, variantB: 0, variantC: 0 } },
  ])
  expect(previewUrl.mock.calls).toEqual([[{ collection: 'pages', id: 10, title: 'Landing', published: true, slug: 'landing' }], [{ collection: 'pages', id: 11, title: 'Draft landing', published: false }]])
  expect(editorUrl.mock.calls).toEqual([[expect.objectContaining({ collection: 'pages', id: 10, draft: false, editor: 'puck', doc: expect.objectContaining({ id: 10 }) })], [expect.objectContaining({ collection: 'pages', id: 11, draft: true, editor: 'puck', doc: expect.objectContaining({ id: 11 }) })]])
})

test('several slots on one page version share one host preview lookup', async () => {
  const { options, payload, req } = blockSetup()
  const page = (payload.documents.pages as Array<{ id: number; puckData: { content: unknown[] } }>).find(doc => doc.id === 10)!
  page.puckData.content.push({ type: 'ExperimentSlot', props: { experiment: { slug: 'hero' }, control: [{}], variantA: [{}] } })
  const previewUrl = vi.fn(async ({ id }) => `/page/${id}`)
  options.admin = { previewUrl }
  const body = await (await handlePreflight(req, { options })).json() as PreflightResult
  const landing = body.placements.filter(placement => placement.id === 10)
  expect(landing.length).toBeGreaterThan(1)
  expect(landing.every(placement => placement.url === '/page/10')).toBe(true)
  expect(previewUrl.mock.calls.filter(([placement]) => placement.id === 10)).toHaveLength(1)
})

test('flag placement rows never get URLs or slots even when host URL options exist', async () => {
  const { options, req } = setup('flag')
  options.flagPoints![0]!.placements = async () => [{ arm: 'control', ok: true }]
  const callback = vi.fn(() => '/link')
  options.admin = { previewUrl: callback, editorUrl: callback }
  const body = await (await handlePreflight(req, { options })).json() as PreflightResult
  expect(body.placements[0]).toEqual({ collection: 'cta', id: 'control', title: 'control', ok: true })
  expect(callback).not.toHaveBeenCalled()
})

test.each(['throws', 'rejects', 'non-string', 'unset'] as const)('optional block URLs tolerate %s independently', async mode => {
  const { options, req, payload } = blockSetup()
  options.admin = mode === 'unset' ? {} : {
    previewUrl: mode === 'throws' ? () => { throw new Error('host unavailable') } : mode === 'rejects' ? async () => { throw new Error('private adapter detail') } : vi.fn().mockReturnValue(12),
    editorUrl: ({ id }) => `/editor/${id}`,
  }
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  const body = await response.json() as PreflightResult
  for (const placement of body.placements) {
    expect(placement).not.toHaveProperty('url')
    if (mode === 'unset') expect(placement).not.toHaveProperty('editorUrl')
    else expect(placement.editorUrl).toBe(`/editor/${placement.id}`)
  }
  expect(payload.logs.filter(log => log.level === 'warn')).toHaveLength(mode === 'unset' ? 0 : 1)
  expect(JSON.stringify(payload.logs)).not.toContain('private adapter detail')
})

test('saved duration does not replace the power-derived suggestion', async () => {
  const { options, req, payload } = setup()
  const now = new Date('2026-11-02T12:00:00Z')
  options.metricSources![0]!.query = async () => [{ unitId: 'a', value: 1, ts: new Date('2026-11-01T12:00:00Z') }]
  payload.documents['xp-experiments']![0]!.analysis = { plannedDurationDays: 28, reachPerDay: 100 }
  const estimate = vi.fn(() => ({ weeks: [], sampleSizeAndRuntime: { primary: { weeks: 3, users: 2100 } } }))
  const response = await handlePreflight(req, { options }, { now, estimate })
  expect(response.status).toBe(200)
  const body = await response.json() as PreflightResult
  expect(body.estimate).toEqual({ weeks: 3, plannedDurationDays: 21, sequentialTuningParameter: 2100, feasible: true })
  expect(estimate).toHaveBeenCalledTimes(2)
})


test('placement failures expose closed codes in preflight, start and logs', async () => {
  const { options, req, payload } = setup('flag')
  options.flagPoints![0]!.placements = async () => { throw new Error('secret-value database password') }
  const body = await (await handlePreflight(req, { options })).json()
  expect(body.checks).toContainEqual({ code: 'flag-placement-missing', ok: false, detail: 'placements-failed' })
  const { start } = await import('../../src/transitions/start.js')
  const refusal = await start(req, { experimentId: 'one', options }).catch(error => error)
  expect(refusal).toMatchObject({ code: 'flag-placement-missing', detail: 'placements-failed' })
  expect(JSON.stringify([body, refusal, payload.logs])).not.toContain('secret-value')
  expect(payload.logs).toContainEqual(expect.objectContaining({ level: 'error', args: [expect.objectContaining({ experimentId: 'one', collection: 'cta', id: 'one', err: expect.objectContaining({ name: 'Error' }) }), 'Experiment placement lookup failed'] }))
})

test.each(['Forbidden', 'NotFound'])(`placement %s is classified by name`, async name => {
  const { options, req } = setup('flag')
  options.flagPoints![0]!.placements = async () => { const error = new Error('secret-value'); error.name = name; throw error }
  const body = await (await handlePreflight(req, { options })).json()
  expect(body.checks).toContainEqual({ code: 'flag-placement-missing', ok: false, detail: name === 'Forbidden' ? 'forbidden' : 'not-found' })
  expect(JSON.stringify(body)).not.toContain('secret-value')
})


test.each(['/async-page', null, undefined])('async preview adapter returns %j without blocking preflight', async url => {
  const { options, req } = blockSetup()
  options.admin = { previewUrl: async () => url, editorUrl: ({ id }) => `/editor/${id}` }
  const response = await handlePreflight(req, { options })
  expect(response.status).toBe(200)
  const body = await response.json() as PreflightResult
  for (const placement of body.placements) {
    if (url) expect(placement.url).toBe(url)
    else expect(placement).not.toHaveProperty('url')
    expect(placement.editorUrl).toBe(`/editor/${placement.id}`)
  }
})

test('preview lookups time out after two seconds, log once, and consume late rejection', async () => {
  vi.useFakeTimers()
  const { options, req, payload } = blockSetup()
  let reject!: (cause: Error) => void
  options.admin = {
    previewUrl: () => new Promise<string>((_, fail) => { reject = fail }),
    editorUrl: ({ id }) => `/editor/${id}`,
  }
  let finished = false
  const pending = handlePreflight(req, { options }).then(response => { finished = true; return response })
  await vi.advanceTimersByTimeAsync(1999)
  expect(finished).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  const response = await pending
  expect(response.status).toBe(200)
  const body = await response.json() as PreflightResult
  expect(body.placements).toHaveLength(2)
  expect(body.placements.every(p => !('url' in p) && p.editorUrl === `/editor/${p.id}`)).toBe(true)
  expect(payload.logs.filter(log => log.level === 'warn')).toHaveLength(1)
  expect(vi.getTimerCount()).toBe(0)
  reject(new Error('late private rejection'))
  await vi.advanceTimersByTimeAsync(0)
  expect(payload.logs.filter(log => log.level === 'warn')).toHaveLength(1)
})

test('at most eight preview adapters run concurrently and placement order survives out-of-order results', async () => {
  vi.useFakeTimers()
  const { options, req, payload } = blockSetup()
  payload.documents.pages = Array.from({ length: 19 }, (_, id) => ({ ...payload.documents.pages![0]!, id }))
  let active = 0, peak = 0
  const previewUrl = vi.fn(async ({ id }: { id: string | number }) => {
    active++
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 10 + (19 - Number(id))))
    active--
    return `/page/${id}`
  })
  options.admin = { previewUrl }
  const pending = handlePreflight(req, { options })
  await vi.advanceTimersByTimeAsync(0)
  expect(previewUrl).toHaveBeenCalledTimes(8)
  expect(active).toBe(8)
  await vi.runAllTimersAsync()
  const body = await (await pending).json() as PreflightResult
  expect(peak).toBe(8)
  expect(active).toBe(0)
  expect(previewUrl).toHaveBeenCalledTimes(19)
  expect(body.placements.map(p => p.url)).toEqual(Array.from({ length: 19 }, (_, id) => `/page/${id}`))
  expect(vi.getTimerCount()).toBe(0)
})

test('timed-out host callbacks retain their permits and remaining placements keep editor links', async () => {
  vi.useFakeTimers()
  const { options, req, payload } = blockSetup()
  payload.documents.pages = Array.from({ length: 19 }, (_, id) => ({ ...payload.documents.pages![0]!, id }))
  const rejects: Array<(cause: Error) => void> = []
  const previewUrl = vi.fn(() => new Promise<string>((_, reject) => { rejects.push(reject) }))
  options.admin = { previewUrl, editorUrl: ({ id }) => `/editor/${id}` }
  const pending = handlePreflight(req, { options })
  await vi.advanceTimersByTimeAsync(0)
  expect(previewUrl).toHaveBeenCalledTimes(8)
  await vi.advanceTimersByTimeAsync(2000)
  const response = await pending
  expect(response.status).toBe(200)
  const body = await response.json() as PreflightResult
  expect(body.placements).toHaveLength(19)
  expect(previewUrl).toHaveBeenCalledTimes(8)
  expect(body.placements.every(p => !('url' in p) && p.editorUrl === `/editor/${p.id}`)).toBe(true)
  expect(payload.logs.filter(log => log.level === 'warn')).toHaveLength(1)
  for (const reject of rejects) reject(new Error('late private rejection'))
  await vi.advanceTimersByTimeAsync(0)
  expect(previewUrl).toHaveBeenCalledTimes(8)
  expect(vi.getTimerCount()).toBe(0)
})

test.each([false, true])('page preflight uses default-locale host adapters and metadata (localized: %s)', async localized => {
  const { options, req: originalReq, payload } = setup()
  if (localized) Object.assign(payload.config, { localization: { defaultLocale: 'en', fallback: true, localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr', fallbackLocale: ['en'] }] } })
  const req = localized ? localizedPreflightRequest(originalReq, 'fr') : originalReq
  const findByPath = vi.fn(async (path: string, hostReq: PayloadRequest) => {
    if (localized) expect(hostReq).toMatchObject({ locale: 'en', fallbackLocale: 'en', user: req.user })
    return { id: path === '/original' ? 1 : 2, published: true }
  })
  const other = vi.fn(async () => null)
  options.pages = { collections: [{ slug: 'other', pathOf: () => null, findByPath: other }, { slug: 'pages', pathOf: doc => String(doc.path), findByPath }] }
  options.admin = { previewUrl: vi.fn(({ title, slug }) => `/preview/${slug}?title=${title}`), editorUrl: vi.fn(({ doc, editor }) => `/edit/${editor}/${doc?.id}`) }
  Object.assign(payload.config, { collections: [{ slug: 'pages', admin: { useAsTitle: 'title' } }] })
  payload.documents.pages = [{ id: 1, title: 'Original', path: '/original', slug: 'original', _status: 'published' }, { id: 2, title: 'Version', path: '/version', slug: 'version', _status: 'published' }]
  Object.assign(payload.documents['xp-experiments']![0]!, { kind: 'page', pageCollection: 'pages', exposurePolicy: 'pageview', arms: defaultArms('page').map((arm, index) => ({ ...arm, pageTarget: index ? '/version' : '/original' })) })
  const response = await handlePreflight(req, { options })
  const result = await response.json() as PreflightResult
  expect(result.placements).toEqual([])
  expect(result.pagePlacements).toEqual([
    { arm: 'control', path: '/original', collection: 'pages', id: 1, title: 'Original', published: true, slug: 'original', url: '/preview/original?title=Original', editorUrl: '/edit/page/1' },
    { arm: 'variantA', path: '/version', collection: 'pages', id: 2, title: 'Version', published: true, slug: 'version', url: '/preview/version?title=Version', editorUrl: '/edit/page/2' },
  ])
  expect(options.admin.editorUrl).toHaveBeenCalledWith({ collection: 'pages', id: 1, draft: false, editor: 'page', doc: payload.documents.pages[0] })
  expect(options.admin.previewUrl).toHaveBeenCalledWith({ collection: 'pages', id: 1, title: 'Original', published: true, slug: 'original' })
  expect(other).not.toHaveBeenCalled()
  expect(payload.calls.filter(call => call.method === 'findByID').every(call => call.args.overrideAccess === false && (localized
    ? (call.args.req as PayloadRequest).locale === 'en' && (call.args.req as PayloadRequest).fallbackLocale === 'en'
    : call.args.req === req))).toBe(true)
  if (localized) expect(req.locale).toBe('fr')
})

test('where-used and readiness exclude hidden placements and retain partial visibility', async () => {
  const { options, payload, req } = blockSetup()
  const make = (id: number, visibility: unknown) => ({ id, title: `Page ${id}`, _status: 'published', puckData: { content: [{
    type: 'ExperimentSlot', props: { id: `slot-${id}`, experiment: { slug: 'hero' }, _visibility: visibility, control: [{}], variantA: [{}] },
  }] } })
  payload.documents.pages = [make(10, { hidden: true }), make(11, { hideOn: ['phone', 'tablet', 'desktop'] }), make(12, { hideOn: ['phone'] })]
  const answer = await (await handlePreflight(req, { options })).json() as PreflightResult
  expect(answer.placements.map(place => place.id)).toEqual([12])
  expect(answer.checks.find(check => check.code === 'no-placements')?.ok).toBe(true)
  payload.documents.pages.pop()
  const hiddenOnly = await (await handlePreflight(req, { options })).json() as PreflightResult
  expect(hiddenOnly.placements).toEqual([])
  expect(hiddenOnly.checks).toContainEqual({ code: 'no-placements', ok: false })
})


test.each(['fr', 'xx', 'all', '', undefined])('preflight validates metadata locale %j without changing the all-language scan or checks', async requested => {
  const { options, payload, req } = setup()
  const experiment = payload.documents['xp-experiments']![0]!
  Object.assign(experiment, { kind: 'block', arms: defaultArms('block'), exposurePolicy: 'render' })
  options.puck = { enabled: true, collections: ['pages'] }
  Object.assign(payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en', label: 'English' }, { code: 'fr', label: 'French' }] },
    collections: [{ slug: 'pages', fields: [{ name: 'puckData', type: 'json', localized: true }, { name: 'title', type: 'text', localized: true }] }] })
  const content = { content: [{ type: 'ExperimentSlot', props: { experiment: { slug: 'hero' }, control: [{}], variantA: [] } }] }
  payload.documents.pages = [{ id: 10, _status: 'published', title: { en: 'Home', fr: 'Accueil' }, puckData: { en: content, fr: content } }]
  const localizedReq = localizedPreflightRequest(req, requested)
  const originalLocale = localizedReq.locale
  const body = await (await handlePreflight(localizedReq, { options })).json() as PreflightResult
  expect(body.checks.find(check => check.code === 'empty-slot')?.detail).toEqual([expect.objectContaining({ title: `${requested === 'fr' ? 'Accueil' : 'Home'} · All languages` })])
  const { preflightData } = await import('../../src/transitions/preflightData.js')
  Object.assign(req, { locale: 'en', fallbackLocale: 'en' })
  expect(body).toEqual(await preflightData(req, { experimentId: 'one', options, placementLocale: requested === 'fr' ? 'fr' : 'en' }))
  expect(localizedReq.locale).toBe(originalLocale)
  expect(payload.calls.filter(call => call.args.collection === 'pages').every(call => call.args.locale === 'all' && call.args.fallbackLocale === false)).toBe(true)
  expect(payload.calls.every(call => call.method === 'find')).toBe(true)
  expect(payload.dbCalls).toEqual([])
})


// Match createPayloadRequest: sanitize URL locale/fallback, then extend a native Request.
function localizedPreflightRequest(req: PayloadRequest, locale?: string): PayloadRequest {
  const url = `https://example.test/api/xp/experiments/one/preflight${locale === undefined ? '' : `?locale=${locale}`}`
  return Object.assign(new Request(url, { headers: { 'x-lane': 'rc7-fix13' } }), {
    payload: req.payload, user: req.user, context: req.context, routeParams: req.routeParams, transactionID: req.transactionID,
    ...sanitizeLocales({ locale: new URL(url).searchParams.get('locale')!, fallbackLocale: null, localization: req.payload.config.localization }),
  }) as PayloadRequest
}

test('a metadata locale does not change the request given to host placement adapters', async () => {
  const { req: originalReq, payload, options } = setup('flag')
  Object.assign(payload.config, { localization: { defaultLocale: 'en', fallback: true, localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr', fallbackLocale: ['en'] }] } })
  originalReq.transactionID = 'metadata-transaction'
  const req = localizedPreflightRequest(originalReq, 'fr')
  expect(req).toMatchObject({ locale: 'fr', fallbackLocale: ['en'] })
  const placements = vi.fn(async ({ req: hostReq }: { req: PayloadRequest }) => {
    expect(hostReq).toMatchObject({ locale: 'en', fallbackLocale: 'en', user: req.user, transactionID: req.transactionID })
    expect(hostReq.headers.get('x-lane')).toBe('rc7-fix13')
    expect(hostReq.url).toBe(req.url)
    expect(hostReq.method).toBe('GET')
    expect(hostReq.signal).toBe(req.signal)
    return [{ arm: 'control', ok: true }, { arm: 'variantA', ok: true }]
  })
  options.flagPoints![0]!.placements = placements
  const body = await (await handlePreflight(req, { options })).json() as PreflightResult
  expect(body.checks.every(check => check.ok)).toBe(true)
  expect(placements).toHaveBeenCalledOnce()
  expect(req).toMatchObject({ locale: 'fr', fallbackLocale: ['en'] })
})
