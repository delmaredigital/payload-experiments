import { API_MESSAGES } from '../../src/testSurface/copy/common.js'
import { afterEach, beforeEach, expect, expectTypeOf, test, vi } from 'vitest'
import { createApi } from '../../src/testSurface/api.js'
import type { DeleteImpactResult, ClickKeysResult, ErrorEnvelope, ResultsResponse } from '../../src/types/endpoints.js'
import type { ExperimentKind, Status } from '../../src/types/contracts.js'

const fetchMock = vi.fn<typeof fetch>()
const api = createApi('/custom/api/')
beforeEach(() => vi.stubGlobal('fetch', fetchMock))
afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset() })
function respond(body: unknown, status = 200) { fetchMock.mockResolvedValueOnce(Response.json(body, { status })) }

test('success is typed data', async () => {
  const data = { doc: { id: 1 }, revision: 3 }
  respond(data)
  expect(await api.start(1)).toEqual({ ok: true, data })
})
test('results returns the typed experiment identity', async () => {
  const data = { experiment: { name: 'Signup form', kind: 'flag', status: 'running' }, phases: [], snapshot: null } satisfies ResultsResponse
  respond(data)
  const result = await api.results(1)
  if (!result.ok) throw new Error(result.message)
  expectTypeOf(result.data).toEqualTypeOf<ResultsResponse | undefined>()
  expectTypeOf<ResultsResponse['experiment']>().toEqualTypeOf<{ name: string; kind: ExperimentKind; status: Status } | undefined>()
  expect(result.data).toEqual(data)
})
test('the first core refusal supplies the code and message', async () => {
  respond({ errors: [{ code: 'invalid-status', message: 'Stop the test first.' }, { code: 'forbidden', message: 'Ignored' }] } satisfies ErrorEnvelope, 409)
  expect(await api.start(1)).toEqual({ ok: false, status: 409, code: 'invalid-status', message: 'Stop the test first.', retryable: false })
})
test('Payload lock errors may omit a code', async () => {
  respond({ errors: [{ message: 'This field is locked.' }] }, 400)
  expect(await api.start(1)).toEqual({ ok: false, status: 400, message: 'This field is locked.', retryable: false })
})
test.each([
  ['not-found', 404, 'This test no longer exists.', false],
  ['commit-unverified', 500, 'The change may not have been saved. Reload to check.', true],
  ['not-implemented', 422, "This isn't available yet.", false],
  ['unauthenticated', 422, 'Your session has expired. Sign in again.', false],
  ['forbidden', 403, "You don't have permission to do this.", false],
  ['future-code', 422, 'Server explanation', false],
] as const)('maps %s', async (code, status, message, retryable) => {
  respond({ errors: [{ code, message: 'Server explanation' }] }, status)
  expect(await api.stop(1)).toEqual({ ok: false, status, code, message, retryable })
})
test('501 overrides the code', async () => {
  respond({ errors: [{ message: 'CORE-15' }] }, 501)
  expect(await api.results(1)).toEqual({ ok: false, status: 501, code: 'not-implemented', message: "This isn't available yet.", retryable: false })
})
test('HTTP statuses map even without a coded envelope', async () => {
  for (const [status, message] of [[401, 'Your session has expired. Sign in again.'], [404, 'This test no longer exists.'], [403, "You don't have permission to do this."]] as const) {
    respond({}, status)
    expect(await api.start(1)).toMatchObject({ ok: false, status, message })
  }
})
test.each([true, false])('per-request not-found copy covers JSON and non-JSON errors: %s', async json => {
  const calls = [
    () => api.addMetric(1, { metric: 2, role: 'secondary' }, { notFound: 'Goal missing' }),
    () => api.allocate(1, { allocation: 75 }, { notFound: 'Round changed' }),
    () => api.results(1, { phase: 2, notFound: 'Round missing' }),
  ]
  for (const [index, message] of ['Goal missing', 'Round changed', 'Round missing'].entries()) {
    fetchMock.mockResolvedValueOnce(json ? Response.json({ errors: [{ code: 'not-found', message: 'Developer text' }] }, { status: 404 }) : new Response('Not found', { status: 404 }))
    expect(await calls[index]!()).toMatchObject({ ok: false, status: 404, message })
  }
  respond({ errors: [{ code: 'not-found', message: 'Experiment not found' }] }, 404)
  expect(await api.stop(1)).toMatchObject({ ok: false, message: 'This test no longer exists.' })
  respond({}, 404)
  expect(await api.results(1)).toMatchObject({ ok: false, message: 'This test no longer exists.' })
})
test('network failure resolves, never rejects', async () => {
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  await expect(api.start(1)).resolves.toEqual({ ok: false, status: 0,
    message: "Couldn't reach the server. Check your connection.", retryable: true })
})
test('malformed JSON and malformed error bodies never reject', async () => {
  for (const status of [500, 501]) {
    fetchMock.mockResolvedValueOnce(new Response('not json', { status }))
    const result = await api.results(1)
    expect(result.ok).toBe(false)
    if (!result.ok) { expect(result.status).toBe(status); expect(result.message).toBeTruthy() }
  }
  for (const body of [null, {}, { errors: [] }, { errors: [null] }, { errors: 'bad' }]) {
    respond(body, 422)
    await expect(api.start(1)).resolves.toMatchObject({ ok: false, status: 422, retryable: false })
  }
})
const endpoints = [
  ['start', () => api.start('id /?'), undefined],
  ['allocate', () => api.allocate('id /?', { allocation: 75 }), { allocation: 75 }],
  ['add-metric', () => api.addMetric('id /?', { metric: 2, role: 'guardrail' }), { metric: 2, role: 'guardrail' }],
  ['stop', () => api.stop('id /?'), undefined],
  ['decide', () => api.decide('id /?', { winnerArm: 'variantA', note: 'Ship', confirmation: 'Variant A' }), { winnerArm: 'variantA', note: 'Ship', confirmation: 'Variant A' }],
  ['release-holdout', () => api.releaseHoldout('id /?'), undefined],
  ['release-pages', () => api.releasePages('id /?'), undefined],
  ['make-content', () => api.makeContent('id /?'), undefined],
  ['content-report/restore', () => api.restoreContentEntry('id /?', { collection: 'pages', id: 'page /?' }), { collection: 'pages', id: 'page /?' }],
  ['content-report/dismiss', () => api.dismissContentEntry('id /?', { collection: 'pages', id: 'page /?' }), { collection: 'pages', id: 'page /?' }],
  ['archive', () => api.archive('id /?', { mode: 'discard', confirmation: 'discard winner' }), { mode: 'discard', confirmation: 'discard winner' }],
  ['recompute', () => api.recompute('id /?'), undefined],
] as const
for (const [action, call, body] of endpoints) test(`${action}: POST URL and body`, async () => {
  respond({})
  await call()
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`/custom/api/xp/experiments/id%20%2F%3F/${action}`, {
    method: 'POST', credentials: 'include', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
})
test('GET endpoint URLs, query and credentials', async () => {
  const cases = [
    [() => api.preflight(1), '/1/preflight'],
    [() => api.previewToken(1, 'variant &A'), '/1/preview-token?arm=variant%20%26A'],
    [() => api.results(1), '/1/results'],
    [() => api.results(1, { phase: 2, series: true }), '/1/results?phase=2&series=1'],
    [() => api.results(1, { phase: 0, series: false }), '/1/results?phase=0'],
    [() => api.summary([1, 'id &x']), '/summary?ids=1,id%20%26x'],
    
  ] as const
  for (const [call, suffix] of cases) {
    respond({})
    await call()
    expect(fetchMock).toHaveBeenLastCalledWith(`/custom/api/xp/experiments${suffix}`, { method: 'GET', credentials: 'include' })
  }
})

test.each([
  [200, ''], [200, 'not json'], [204, null],
] as const)('successful %s with body %s resolves with undefined data', async (status, body) => {
  fetchMock.mockResolvedValueOnce(new Response(body, { status }))
  await expect(api.recompute(1)).resolves.toEqual({ ok: true, data: undefined })
})
test('a non-JSON 501 cannot be retried', async () => {
  fetchMock.mockResolvedValueOnce(new Response('not implemented', { status: 501 }))
  await expect(api.start(1)).resolves.toMatchObject({ ok: false, retryable: false, message: "This isn't available yet." })
})
test('recompute returns a typed snapshot id', async () => {
  respond({ snapshotId: 'snapshot-1' })
  const result = await api.recompute(1)
  if (!result.ok) throw new Error(result.message)
  expectTypeOf(result.data).toEqualTypeOf<{ snapshotId: string } | undefined>()
  expect(result.data?.snapshotId).toBe('snapshot-1')
})
test('results query works without URLSearchParams.size', async () => {
  const query = new URLSearchParams()
  Object.defineProperty(query, 'size', { get() { throw new Error('size is unavailable') } })
  const constructor = vi.spyOn(globalThis, 'URLSearchParams').mockImplementation(function () { return query })
  try {
    respond({})
    await api.results(1, { phase: 2, series: true })
    expect(fetchMock).toHaveBeenCalledWith('/custom/api/xp/experiments/1/results?phase=2&series=1', { method: 'GET', credentials: 'include' })
  } finally { constructor.mockRestore() }
})
test('empty summary resolves without a request', async () => {
  await expect(api.summary([])).resolves.toEqual({ ok: true, data: {} })
  expect(fetchMock).not.toHaveBeenCalled()
})
test('summary encodes each id before joining with comma separators', async () => {
  respond({})
  await api.summary(['id &x', 'id /?'])
  expect(fetchMock).toHaveBeenCalledWith('/custom/api/xp/experiments/summary?ids=id%20%26x,id%20%2F%3F', { method: 'GET', credentials: 'include' })
})
test('summary batches at 100 ids and merges every result', async () => {
  const ids = Array.from({ length: 201 }, (_, index) => String(index))
  const data = Object.fromEntries(ids.map(id => [id, { exposures: Number(id), days: 1, verdict: null }]))
  for (let offset = 0; offset < ids.length; offset += 100) {
    respond(Object.fromEntries(ids.slice(offset, offset + 100).map(id => [id, data[id]])))
  }
  await expect(api.summary(ids)).resolves.toEqual({ ok: true, data })
  expect(fetchMock).toHaveBeenCalledTimes(3)
  for (let index = 0; index < 3; index++) {
    expect(fetchMock).toHaveBeenNthCalledWith(index + 1, `/custom/api/xp/experiments/summary?ids=${ids.slice(index * 100, (index + 1) * 100).join(',')}`, { method: 'GET', credentials: 'include' })
  }
})
test('summary returns a failed batch rather than partial success', async () => {
  respond({})
  respond({ errors: [{ code: 'forbidden', message: 'Denied' }] }, 403)
  await expect(api.summary(Array.from({ length: 101 }, (_, index) => index)))
    .resolves.toMatchObject({ ok: false, status: 403 })
})

test.each(['dismissContentEntry', 'restoreContentEntry'] as const)('%s uses the content-report endpoint and exact body', async method => {
  const data = { doc: { decision: { contentReport: { docs: [] } } } }
  respond(data)
  await expect(api[method]('id /?', { collection: 'pages', id: 12 })).resolves.toEqual({ ok: true, data })
  const action = method === 'dismissContentEntry' ? 'dismiss' : 'restore'
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`/custom/api/xp/experiments/id%20%2F%3F/content-report/${action}`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ collection: 'pages', id: 12 }),
  })
})

test('page picker and placement status use the configured API base', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ docs: [], hasNextPage: false }))
  const api = createApi('/custom-api')
  await api.pages({ collection: 'pages', q: 'new copy', page: 2 })
  expect(fetcher).toHaveBeenLastCalledWith('/custom-api/xp/pages?collection=pages&q=new+copy&page=2', expect.objectContaining({ method: 'GET' }))
  await api.placementStatus({ docs: [{ collection: 'pages', id: 1 }] })
  expect(fetcher).toHaveBeenLastCalledWith('/custom-api/xp/placements/status', expect.objectContaining({ method: 'POST', body: JSON.stringify({ docs: [{ collection: 'pages', id: 1 }] }) }))
  await createApi('/custom-api', 'fr').placementStatus({ docs: [{ collection: 'pages', id: 1 }] })
  expect(fetcher).toHaveBeenLastCalledWith('/custom-api/xp/placements/status?locale=fr', expect.objectContaining({ method: 'POST' }))
})


test('wrapBlock calls the always-built manage endpoint with row ids', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 1 }))
  const body = { collection: 'pages', id: 1, field: 'layout', blockId: 'row', experiment: 'hero' }
  await createApi('/api').wrapBlock(body)
  expect(fetcher).toHaveBeenCalledWith('/api/xp/blocks/wrap', expect.objectContaining({ method: 'POST', body: JSON.stringify(body), credentials: 'include' }))
})

test('clickKeys returns the named response type from the manager route', async () => {
  const data = { keys: [{ key: 'join', arms: ['control'], label: 'CTA' }] }
  respond(data)
  const result = await api.clickKeys('xp/one')
  if (!result.ok) throw new Error(result.message)
  expectTypeOf(result.data).toEqualTypeOf<ClickKeysResult | undefined>()
  expect(result.data).toEqual(data)
  expect(fetchMock.mock.calls[0]![0]).toBe('/custom/api/xp/experiments/xp%2Fone/click-keys')
}, 5_000) // Measured 1 ms locally; cap exceeds 3×.

test('page lookup encodes the raw stored path without normalising it', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ docs: [], hasNextPage: false })))
  vi.stubGlobal('fetch', fetcher)
  await createApi('/custom-api').pages({ collection: 'pages', path: 'Raw path/?a=1' })
  expect(fetcher).toHaveBeenLastCalledWith('/custom-api/xp/pages?collection=pages&path=Raw+path%2F%3Fa%3D1', expect.objectContaining({ method: 'GET', credentials: 'include' }))
})


test('findTestIdBySlug uses the collection REST route, encoded filter, and manager credentials', async () => {
  respond({ docs: [{ id: 'test-one' }, { id: 'ignored' }] })
  expect(await api.findTestIdBySlug('hero /?&')).toEqual({ ok: true, data: 'test-one' })
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/custom/api/xp-experiments?where[slug][equals]=hero%20%2F%3F%26&depth=0&limit=1', { method: 'GET', credentials: 'include' })
})
test('a missing draft lookup gives the block-specific not-found refusal', async () => {
  respond({ docs: [] })
  expect(await api.findTestIdBySlug('missing')).toEqual({ ok: false, status: 404, code: 'not-found', message: 'This test was already deleted. Reload the page.', retryable: false })
})
test.each([true, false])('a route-level lookup 404 uses the normal not-found refusal (JSON=%s)', async json => {
  fetchMock.mockResolvedValueOnce(json ? Response.json({ errors: [{ message: 'Not found' }] }, { status: 404 }) : new Response('Not found', { status: 404 }))
  expect(await api.findTestIdBySlug('hero-test')).toMatchObject({ ok: false, status: 404, message: 'This test no longer exists.' })
})
test('deleteTest uses collection DELETE with an encoded id and credentials', async () => {
  respond({ id: 1 })
  expect(await api.deleteTest('id /?')).toEqual({ ok: true, data: { id: 1 } })
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/custom/api/xp-experiments/id%20%2F%3F', { method: 'DELETE', credentials: 'include' })
})
test.each([
  [403, { errors: [{ message: 'You are not allowed to perform this action.' }] }, API_MESSAGES.forbidden],
  [404, { errors: [{ code: 'not-found', message: 'Not found' }] }, API_MESSAGES.testAlreadyDeleted],
  [409, { errors: [{ code: 'invalid-status', message: 'Only draft or archived tests can be deleted.' }] }, API_MESSAGES.deleteInvalidStatus],
] as const)('DELETE %s retains its refusal', async (status, body, message) => {
  respond(body, status)
  expect(await api.deleteTest(1)).toMatchObject({ ok: false, status, message })
})
test.each([[403, API_MESSAGES.forbidden], [404, API_MESSAGES.testAlreadyDeleted]] as const)('non-JSON DELETE %s retains its refusal', async (status, message) => {
  fetchMock.mockResolvedValueOnce(new Response('Refused', { status }))
  expect(await api.deleteTest(1)).toMatchObject({ ok: false, status, message })
})

test.each([
  [401, 'invalid-status', API_MESSAGES.unauthenticated],
  [403, 'invalid-status', API_MESSAGES.forbidden],
  [500, 'commit-unverified', API_MESSAGES.commitUnverified],
] as const)('delete respects status copy before server text (%s)', async (status, code, message) => {
  respond({ errors: [{ code, message: 'Developer text' }] }, status)
  expect(await api.deleteTest(1)).toMatchObject({ ok: false, message })
})
test.each([
  [403, API_MESSAGES.forbidden], [404, API_MESSAGES.testAlreadyDeleted], [409, API_MESSAGES.testNoLongerDraft],
] as const)('draft delete distinguishes permission from stale status (%s)', async (status, message) => {
  respond({ errors: [{ ...(status === 409 ? { code: 'invalid-status' } : {}), message: 'Developer text' }] }, status)
  expect(await api.deleteTest(1, { draft: true })).toMatchObject({ ok: false, message })
})

test('delete impact is a typed manager GET with the encoded id and configured API base', async () => {
  respond({ effect: 'none' } satisfies DeleteImpactResult)
  const result = await api.deleteImpact('test/id')
  if (!result.ok) throw new Error(result.message)
  expectTypeOf(result.data).toEqualTypeOf<DeleteImpactResult | undefined>()
  expect(fetchMock).toHaveBeenCalledWith('/custom/api/xp/experiments/test%2Fid/delete-impact', expect.objectContaining({ method: 'GET', credentials: 'include' }))
})


test('delete impact encodes the selected content locale as a query parameter', async () => {
  respond({ effect: 'none' })
  await createApi('/custom/api/', 'fr-CA').deleteImpact('id/42')
  expect(fetchMock).toHaveBeenCalledWith('/custom/api/xp/experiments/id%2F42/delete-impact?locale=fr-CA', expect.objectContaining({ method: 'GET' }))
})


test('preflight sends only the optional metadata locale and leaves transition URLs unchanged', async () => {
  respond({ checks: [], placements: [] })
  await createApi('/custom/api/', 'fr-CA').preflight('id/42')
  expect(fetchMock).toHaveBeenLastCalledWith('/custom/api/xp/experiments/id%2F42/preflight?locale=fr-CA', expect.objectContaining({ method: 'GET' }))
  respond({ doc: { id: 'id/42' }, revision: 1 })
  await createApi('/custom/api/', 'fr-CA').start('id/42')
  expect(fetchMock).toHaveBeenLastCalledWith('/custom/api/xp/experiments/id%2F42/start', expect.objectContaining({ method: 'POST' }))
})
