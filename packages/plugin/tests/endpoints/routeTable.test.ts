import { createHmac } from 'node:crypto'
import type { PayloadRequest } from 'payload'
import { afterEach, describe, expect, test, vi } from 'vitest'
import * as unitCookie from '../../src/runtime/cookie.js'
import { XpNotImplemented, XpRefusal } from '../../src/errors.js'
import { buildEndpoints, ROUTES } from '../../src/endpoints/index.js'
import { defineExperimentsProxyRuntime } from '../../src/runtime/proxyRuntime.js'
import { defineExperimentsServerRuntime } from '../../src/server/serverRuntime.js'
import type { ResolvedOptions, ExperimentsAccess } from '../../src/types/contracts.js'
import { fakeReq } from '../_fakes/req.js'
import { fakePayload } from '../_fakes/payload.js'

afterEach(() => vi.restoreAllMocks())

const paths = [
  ['get', '/xp/manifest'], ['post', '/xp/events'],
  ...['build-cohorts', 'start', 'allocate', 'add-metric', 'stop', 'pause', 'resume', 'reschedule', 'cancel-schedule', 'decide', 'release-holdout', 'release-pages', 'make-content', 'content-report/dismiss', 'content-report/restore', 'archive'].map(action => ['post', `/xp/experiments/:id/${action}`]),
  ['get', '/xp/experiments/:id/delete-impact'], ['get', '/xp/experiments/:id/preflight'], ['get', '/xp/experiments/:id/version'], ['get', '/xp/experiments/:id/preview-token'],
  ['get', '/xp/experiments/:id/results'], ['post', '/xp/experiments/:id/recompute'], ['get', '/xp/experiments/summary'], ['get', '/xp/experiments/paused-by'],
  ['post', '/xp/blocks/wrap'], ['get', '/xp/experiments/:id/click-keys'], ['get', '/xp/pages'], ['get', '/xp/cohort-sources'], ['get', '/xp/experiments/:id/duplicate-original'], ['post', '/xp/experiments/:id/duplicate-original'], ['post', '/xp/placements/status'], ['get', '/xp/editor-surface'],
]
function options(value: unknown = true, readResults?: ExperimentsAccess): ResolvedOptions {
  return {
    runtime: defineExperimentsServerRuntime(defineExperimentsProxyRuntime({ secret: ['first-experiments-test-signing-key', 'previous-experiments-test-signing-key'], apiRoute: '/api', rateLimitUnit: false }), { getPayload: vi.fn() }),
    events: { rateLimit: false },
    access: { manage: vi.fn(async () => value) as ExperimentsAccess, readResults },
  }
}
function request(user = true, headers: Record<string, string> = {}): PayloadRequest {
  return { user: user ? { id: 1 } : null, headers: new Headers(headers) } as PayloadRequest
}
async function invoke(path: string, opts: ResolvedOptions, req: PayloadRequest, method?: string): Promise<Response> {
  const endpoint = buildEndpoints({ options: opts }).find(route => route.path === path && (!method || route.method === method))!
  return await endpoint.handler(req)
}
async function assertResponse(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expect(response.headers.get('content-type')).toContain('application/json')
  expect(await response.json()).toEqual({ errors: [{ code, message: expect.any(String) }] })
}
test('each frozen route is registered once, with the expected access kind', () => {
  expect(ROUTES.map(({ method, path }) => [method, path])).toEqual(paths)
  expect(new Set(ROUTES.map(({ method, path }) => `${method}:${path}`)).size).toBe(34)
  expect(ROUTES.map(route => route.access)).toEqual(['manifestKey', 'browserEvents', ...Array(20).fill('manage'), 'readResults', 'manage', 'readResults', ...Array(8).fill('manage'), 'surface'])
  expect(buildEndpoints({ options: options() }).map(({ method, path }) => [method, path])).toEqual(paths)
})

test('test version makes one access-checked lookup and returns only the version fields', async () => {
  const version = { updatedAt: '2026-12-02T00:00:00.000Z', status: 'running', phase: 2 }
  const payload = fakePayload({ collections: { 'xp-experiments': [{ id: 'test-1', ...version, name: 'Test' }] } })
  const req = fakeReq({ payload, user: { id: 1 }, routeParams: { id: 'test-1' } })
  const response = await invoke('/xp/experiments/:id/version', options(), req)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(await response.json()).toEqual(version)
  expect(payload.calls).toEqual([{ method: 'findByID', args: {
    collection: 'xp-experiments', id: 'test-1', req, overrideAccess: false, depth: 0, disableErrors: true,
    select: { updatedAt: true, status: true, phase: true },
  } }])
})
for (const route of ROUTES.filter(route => route.access === 'manage' || route.access === 'readResults')) {
  describe(`${route.method} ${route.path}`, () => {
    test('no user is 401 before invoking access', async () => {
      const opts = options()
      await assertResponse(await invoke(route.path, opts, request(false), route.method), 401, 'unauthenticated')
      expect(opts.access.manage).not.toHaveBeenCalled()
    })
    test.each([false, 'yes', {}])('only literal true grants access (%j)', async value => {
      await assertResponse(await invoke(route.path, options(value), request(), route.method), 403, 'forbidden')
    })
    test('true reaches the handler', async () => {
      // A stand-in handler keeps this test independent of each lane's implementation.
      vi.spyOn(route, 'handler').mockImplementation(async () => new Response(null, { status: 204 }))
      expect((await invoke(route.path, options(), request(), route.method)).status).toBe(204)
    })
    if (route.access === 'readResults') {
      test('explicit readResults overrides manage, also requiring literal true', async () => {
        const req = request()
        const allowed = options(false, vi.fn(async () => true))
        vi.spyOn(route, 'handler').mockImplementation(async () => new Response(null, { status: 204 }))
        expect((await invoke(route.path, allowed, req)).status).toBe(204)
        expect(allowed.access.readResults).toHaveBeenCalledWith({ req })
        expect(allowed.access.manage).not.toHaveBeenCalled()
        for (const value of [false, 'yes', {}]) {
          await assertResponse(await invoke(route.path, options(true, vi.fn(async () => value) as unknown as ExperimentsAccess), req), 403, 'forbidden')
        }
      })
    }
  })
}
test('manifest key is private and uses the first signing secret', async () => {
  for (const header of [undefined, 'wrong', 'a'.repeat(64), 'é'.repeat(32), createHmac('sha256', 'previous-experiments-test-signing-key').update('xp:manifest-key').digest('hex')]) {
    await assertResponse(await invoke('/xp/manifest', options(), request(false, header ? { 'x-xp-manifest-key': header } : {})), 401, 'unauthenticated')
  }
  const key = createHmac('sha256', 'first-experiments-test-signing-key').update('xp:manifest-key').digest('hex')
  // The handler itself belongs to CORE-05; a sentinel proves the wrapper let the key through.
  vi.spyOn(ROUTES.find(route => route.path === '/xp/manifest')!, 'handler').mockImplementation(async () => new Response(null, { status: 204 }))
  expect((await invoke('/xp/manifest', options(), request(false, { 'x-xp-manifest-key': key }))).status).toBe(204)
})
test('browser events refuse absent or unsigned cookies for anonymous requests', async () => {
  const cookieHeaders: Array<Record<string, string>> = [{}, { cookie: 'xp_id=unsigned' }]
  for (const headers of cookieHeaders) {
    await assertResponse(await invoke('/xp/events', options(), fakeReq({ headers })), 401, 'unauthenticated')
  }
})
test('the browser events route accepts a valid cookie or a verified user', async () => {
  const opts = options()
  const cookie = unitCookie.encodeUnitCookie(unitCookie.mintUnitId(), opts.runtime.proxyRuntime.secrets)
  expect((await invoke('/xp/events', opts, fakeReq({ headers: { cookie: `xp_id=${cookie}` }, body: '{"events":[]}' }))).status).toBe(202)
  expect((await invoke('/xp/events', opts, fakeReq({ user: { id: 1 }, body: '{"events":[]}' }))).status).toBe(202)
})

test('make-content is a real manage endpoint (CORE-12b)', async () => {
  await assertResponse(await invoke('/xp/experiments/:id/make-content', options(), request()), 404, 'not-found')
})

describe('handler error mapping', () => {
  const route = ROUTES.find(route => route.path === '/xp/experiments/:id/start')!
  test.each([
    new XpRefusal('invalid-status', 'Wrong status', { x: 1 }, 409),
    new XpRefusal('invalid-body', 'Bad input', { field: 'arms' }, 422),
    new XpRefusal('commit-unverified', 'Commit result unknown', null, 500),
    new XpRefusal('not-found', 'Unknown experiment', undefined, 404),
  ])('maps $code to its status and preserves defined detail', async refusal => {
    vi.spyOn(route, 'handler').mockRejectedValue(refusal)
    const response = await invoke(route.path, options(), request(), route.method)
    expect(response.status).toBe(refusal.status)
    expect(await response.json()).toEqual({ errors: [{ code: refusal.code, message: refusal.message, ...(refusal.detail === undefined ? {} : { detail: refusal.detail }) }] })
  })
  test('maps a synchronous not-implemented throw to 501', async () => {
    vi.spyOn(route, 'handler').mockImplementation(() => { throw new XpNotImplemented('CORE-test') })
    const response = await invoke(route.path, options(), request(), route.method)
    expect(response.status).toBe(501)
    expect(await response.json()).toEqual({ errors: [{ code: 'not-implemented', message: 'CORE-test' }] })
  })
  test('rethrows unexpected errors for Payload to handle', async () => {
    const failure = new Error('unexpected')
    vi.spyOn(route, 'handler').mockRejectedValue(failure)
    await expect(invoke(route.path, options(), request(), route.method)).rejects.toBe(failure)
  })
  test('access denial prevents handler execution', async () => {
    const handler = vi.spyOn(route, 'handler').mockRejectedValue(new Error('must not run'))
    await assertResponse(await invoke(route.path, options(), request(false)), 401, 'unauthenticated')
    await assertResponse(await invoke(route.path, options(false), request()), 403, 'forbidden')
    expect(handler).not.toHaveBeenCalled()
  })
})
test('the browser events handler owns authentication with a fresh context per request', async () => {
  const opts = options()
  const route = ROUTES.find(route => route.access === 'browserEvents')!
  const handler = vi.spyOn(route, 'handler').mockImplementation(async () => Response.json({}))
  const endpoint = buildEndpoints({ options: opts }).find(endpoint => endpoint.path === route.path)!
  const requests = [request(false, { cookie: 'xp_id=signed-cookie' }), request(true)]
  for (const req of requests) expect((await endpoint.handler(req)).status).toBe(200)
  expect(handler).toHaveBeenNthCalledWith(1, requests[0], { options: opts })
  expect(handler).toHaveBeenNthCalledWith(2, requests[1], { options: opts })
  expect(handler.mock.calls[0]?.[1]).not.toBe(handler.mock.calls[1]?.[1])
})

test('page path lookup query uses the existing manager route', async () => {
  const opts = options()
  const req = request()
  Object.assign(req, { url: 'https://host/api/xp/pages?collection=pages&path=%2Flanding' })
  const route = ROUTES.find(route => route.path === '/xp/pages')!
  expect(route.access).toBe('manage')
  const handler = vi.spyOn(route, 'handler').mockImplementation(async () => Response.json({ docs: [], hasNextPage: false }))
  expect((await invoke('/xp/pages', opts, req)).status).toBe(200)
  expect(handler).toHaveBeenCalledWith(req, { options: opts })
})
