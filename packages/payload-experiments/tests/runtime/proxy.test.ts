import 'next/dist/server/node-environment-baseline.js'
import { NextRequest, NextResponse } from 'next/server'
import { adapter } from 'next/dist/server/web/adapter.js'
import { afterEach, expect, test, vi } from 'vitest'
import { assignArm } from '@delmaredigital/experiments-stats'
import { applyExperiments } from '../../src/proxy/apply.js'
import { createExperimentProxy } from '../../src/proxy/createProxy.js'
import { resolveExperiments, type ExperimentsProxyResult } from '../../src/proxy/resolve.js'
import { encodeUnitCookie, readSignedUnit } from '../../src/runtime/cookie.js'
import { normalisePath } from '../../src/runtime/normalisePath.js'
import { sign, verify } from '../../src/runtime/signing.js'
import * as consentFallbackModule from '../../src/proxy/consentFallback.js'
import * as header from '../../src/runtime/header.js'
import { signPreviewToken } from '../../src/runtime/previewToken.js'
import { defineExperimentsProxyRuntime } from '../../src/runtime/proxyRuntime.js'
import * as assignment from '../../src/runtime/assign.js'
import * as cookies from '../../src/runtime/cookie.js'
import { skipPath } from '../../src/proxy/skip.js'
import { serverRequest } from '../../src/server/request.js'

type ManifestRule = Manifest['experiments'][number]['targeting'][number]
/** A manifest targeting rule; the compiled manifest stamps each rule with its attribute type (CORE-05b). */
const rule = (attribute: string, op: 'eq', value: string | boolean) =>
  ({ attribute, op, value, type: typeof value }) as unknown as ManifestRule
import type { Manifest, ManifestExperiment } from '../../src/types/manifest.js'
import type { ExperimentsProxyRuntimeOptions } from '../../src/types/runtime.js'

const secrets = ['proxy-test-only-experiments-signing-key']
const experiment = (patch: Partial<ManifestExperiment> = {}): ManifestExperiment => ({
  id: 'e1', slug: 'hero', kind: 'code', unitType: 'visitor', status: 'running',
  phase: 1, phaseKind: 'test', seed: '0123456789abcdef0123456789abcdef|', coverage: 1,
  arms: [{ key: 'control', kind: 'control', weight: 50 }, { key: 'variantA', kind: 'variant', weight: 50 }],
  targeting: [], exposurePolicy: 'manual', deferrable: false, ...patch,
})
const manifest = (experiments = [experiment()]): Manifest => ({ v: 1, revision: 7, experiments, flagDefaults: {}, archivedWinners: {}, archivedPages: {} })
const runtime = (m = manifest(), patch: Partial<ExperimentsProxyRuntimeOptions> = {}) => defineExperimentsProxyRuntime({
  secret: secrets, apiRoute: '/api', rateLimitUnit: false, loadManifest: async () => m, ...patch,
})
const request = (path = '/', init?: ConstructorParameters<typeof NextRequest>[1]) => {
  const headers = new Headers(init?.headers)
  if (!headers.has('accept')) headers.set('accept', 'text/html')
  return new NextRequest(`https://example.com${path}`, { ...init, headers })
}
const signedRequest = (path = '/', unitId = 'visitor') => request(path, { headers: { cookie: `xp_id=${encodeUnitCookie(unitId, secrets)}` } })
const fetchHeaders = {
  accept: '*/*',
  'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin',
}
const rscHeaders = { ...fetchHeaders, rsc: '1', 'next-router-state-tree': encodeURIComponent(JSON.stringify(['', {}])) }
async function adaptedRequest(path: string, headers: Record<string, string>, preserve: boolean, method = 'GET') {
  // The host config is compiled to this flag in the Next.js proxy adapter.
  vi.stubEnv('__NEXT_NO_MIDDLEWARE_URL_NORMALIZE', preserve ? 'true' : undefined)
  try {
    const handler = vi.fn(async (_request: NextRequest) => NextResponse.next())
    await adapter({
      page: '/proxy', handler,
      request: { url: `https://example.com${path}`, headers, method, signal: new AbortController().signal },
    })
    return handler.mock.calls[0]![0]
  } finally {
    vi.unstubAllEnvs()
  }
}
function decode(result: ExperimentsProxyResult, m: Manifest, visitorId?: string, userId?: string) {
  const value = result.requestHeaders.get('x-xp-assignments')
  expect(value).not.toBeNull()
  const decoded = header.decodeAssignmentsHeader(value!, { secrets, manifest: m, visitorId, userId })
  expect(decoded).not.toBeNull()
  return decoded!
}
const page = (patch: Partial<ManifestExperiment> = {}) => experiment({ kind: 'page', exposurePolicy: 'pageview', arms: [
  { key: 'control', kind: 'control', weight: 0, pageTarget: '/original' },
  { key: 'variantA', kind: 'variant', weight: 100, pageTarget: '/variant' },
], ...patch })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

test('only the active page test can rewrite a shared path, including at an exact schedule boundary', async () => {
  const boundary = '2026-12-05T14:00:00.000Z'
  const first = { ...page(), active: { to: boundary, tz: 'UTC', windows: [] } }
  const second = { ...page({ id: 'e2', slug: 'next' }),
    active: { from: boundary, tz: 'America/New_York', windows: [{ days: ['sat' as const], from: '09:00', to: '10:00' }] } }
  const m = manifest([first, second])
  let now = new Date(boundary)
  const rt = { ...runtime(m), now: () => now }
  const live = await resolveExperiments(signedRequest('/original'), rt)
  expect(live.rewrite?.pathname).toBe('/variant')
  expect(decode(live, m, 'visitor').bySlug).toMatchObject({
    hero: { arm: 'control', exposable: false }, next: { arm: 'variantA', exposable: true },
  })
  now = new Date('2026-12-05T15:00:00Z')
  for (const pathname of ['/original', '/variant']) {
    const off = await resolveExperiments(signedRequest(pathname), rt)
    expect(off.rewrite).toBeUndefined()
    expect(decode(off, m, 'visitor').bySlug.next).toMatchObject({ arm: 'control', exposable: false })
  }
})

test('strips every inbound xp header and forwards a minted signed cookie on this request', async () => {
  const m = manifest(), req = request('/', { headers: {
    'x-xp-request': 'attacker', 'X-XP-Assignments': 'attacker', 'x-xp-anything': 'attacker', cookie: 'other=keep%3Bencoded', 'x-host': 'keep',
  } })
  const result = await resolveExperiments(req, runtime(m))
  expect(result.setCookies).toHaveLength(1)
  const cookie = result.setCookies[0]!
  expect(cookie.value).toMatch(/^v2\.[A-Za-z0-9_-]+\.\d+\.\d+\.[A-Za-z0-9_-]{43}$/)
  const visitorId = readSignedUnit(result.requestHeaders, runtime())!.unitId
  expect(visitorId).toBeTruthy()
  expect(result.requestCookies).toEqual([{ name: 'xp_id', value: cookie.value }])
  expect(result.requestHeaders.get('cookie')).toBe(`other=keep%3Bencoded; xp_id=${cookie.value}`)
  expect(result.requestHeaders.get('x-xp-request')).not.toBe('attacker')
  expect(result.requestHeaders.get('x-xp-anything')).toBeNull()
  expect(result.requestHeaders.get('x-host')).toBe('keep')
  expect(decode(result, m, visitorId).bySlug.hero).toMatchObject({ exposable: true })
  expect(req.headers.get('x-xp-assignments')).toBe('attacker')
  expect(req.cookies.has('xp_id')).toBe(false)
})
test('reissuing a legacy cookie preserves the ID and byte-identical assignment header', async () => {
  const issuedAt = 1_800_000_000_123
  vi.useFakeTimers().setSystemTime(issuedAt)
  const m = manifest(), rt = runtime(m)
  const e = m.experiments[0]!
  for (const id of ['visitor', 'returning', 'mobile-1', 'desktop-2']) {
    const legacy = `${id}.${sign(`xp:unit:${id}`, secrets)}`
    const current = encodeUnitCookie(id, secrets, issuedAt)
    const results = await Promise.all([legacy, current].map(value => resolveExperiments(request('/', { headers: { cookie: `xp_id=${value}` } }), rt)))
    expect(results[1]!.requestHeaders.get('x-xp-assignments')).toBe(results[0]!.requestHeaders.get('x-xp-assignments'))
    expect(results[1]!.setCookies).toEqual([])
    expect(results[0]!.setCookies).toHaveLength(1)
    expect(readSignedUnit(results[0]!.requestHeaders, rt)).toEqual({ unitId: id, issuedAtMs: 'legacy', renewedAtMs: issuedAt })
    expect(results[0]!.requestCookies[0]?.value).toBe(results[0]!.setCookies[0]?.value)
    for (const result of results) {
      const expected = assignArm({ seed: e.seed, unitId: id, weights: e.arms.map(arm => arm.weight), coverage: e.coverage })
      expect(decode(result, m, id).bySlug.hero?.arm).toBe(e.arms[expected]?.key)
    }
  }
})
test.each(['unsigned', `${encodeUnitCookie('old', secrets)}x`, encodeUnitCookie('old', ['wrong-key'])])('replaces an invalid cookie: %s', async value => {
  const result = await resolveExperiments(request('/', { headers: { cookie: `xp_id=${value}` } }), runtime())
  expect(result.setCookies).toHaveLength(1)
  expect(readSignedUnit(result.requestHeaders, runtime())?.unitId).toBeTruthy()
  expect(result.requestHeaders.get('cookie')).not.toContain(value)
})
test('keeps a valid cookie without setting it again', async () => {
  const m = manifest(), req = signedRequest()
  const result = await resolveExperiments(req, runtime(m))
  expect(result.setCookies).toEqual([])
  expect(result.requestCookies).toEqual([])
  expect(result.requestHeaders.get('cookie')).toBe(req.headers.get('cookie'))
  expect(decode(result, m, 'visitor').bySlug.hero!.exposable).toBe(true)
})
test.each(['refused', 'unavailable'])('visitor issuance %s serves Original for visitors and preserves the signed-in assignment', async mode => {
  const m = manifest([page(), experiment({ id: 'e2', slug: 'user', unitType: 'user', deferrable: true, arms: [
    { key: 'control', kind: 'control', weight: 0 }, { key: 'variantA', kind: 'variant', weight: 100 },
  ] })])
  const rateLimitUnit = vi.fn(async () => {
    if (mode === 'unavailable') throw new Error('limiter unavailable')
    return false
  })
  const userId = 'logged-in'
  const rt = runtime(m, { rateLimitUnit, getUnit: () => ({ userId, attributes: {} }) })
  const previous = decode(await resolveExperiments(signedRequest('/variant', 'previous-device'), rt), m, 'previous-device', userId)
  const req = request('/variant', { headers: { cookie: 'other=keep; xp_id=invalid' } })
  const result = await resolveExperiments(req, rt)
  expect(rateLimitUnit).toHaveBeenCalledExactlyOnceWith(req)
  expect(result.setCookies).toEqual([])
  expect(result.requestCookies).toEqual([])
  expect(result.requestHeaders.get('cookie')).toBe('other=keep')
  expect(result.requestHeaders.get('x-xp-request')).toContain('|c1|')
  expect(result.rewrite?.pathname).toBe('/original')
  const decoded = decode(result, m, undefined, userId)
  expect(decoded.deferred).toEqual([])
  expect(decoded.bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
  expect(decoded.bySlug.user).toEqual(previous.bySlug.user)
  expect(decoded.bySlug.user).toMatchObject({ arm: 'variantA', exposable: true })
})

test('weekly visitors retain their ID, original issue time and assignment across the default lifetime', async () => {
  const week = 7 * 86_400_000, issuedAt = 1_800_000_000_000
  vi.useFakeTimers().setSystemTime(issuedAt)
  const limit = vi.fn(() => true), m = manifest()
  const rt = runtime(m, { rateLimitUnit: limit })
  const first = await resolveExperiments(request(), rt)
  let value = first.setCookies[0]!.value
  const id = readSignedUnit(first.requestHeaders, rt)!.unitId
  let refreshes = 0
  for (let visit = 1; visit <= 60; visit++) {
    vi.setSystemTime(issuedAt + visit * week)
    const result = await resolveExperiments(request('/', { headers: { cookie: `xp_id=${value}` } }), rt)
    expect(result.requestHeaders.get('x-xp-assignments')).toBe(first.requestHeaders.get('x-xp-assignments'))
    expect(readSignedUnit(result.requestHeaders, rt)).toMatchObject({ unitId: id, issuedAtMs: issuedAt })
    if (result.setCookies.length) {
      expect(result.setCookies[0]?.maxAge).toBe(365 * 86400)
      value = result.setCookies[0]!.value
      refreshes++
    }
  }
  expect(refreshes).toBe(2)
  expect(limit).toHaveBeenCalledOnce()
})

test.each([true, false])('expired cookies use the normal issuance decision (%s)', async allow => {
  const now = 1_800_000_000_000, day = 86_400_000
  vi.useFakeTimers().setSystemTime(now)
  const value = encodeUnitCookie('expired', secrets, now - day)
  const req = request('/', { headers: { cookie: `xp_id=${value}; other=keep` } })
  const limit = vi.fn(() => allow), rt = runtime(manifest(), { cookie: { maxAgeDays: 1 }, rateLimitUnit: limit })
  const result = await resolveExperiments(req, rt)
  expect(limit).toHaveBeenCalledExactlyOnceWith(req)
  expect(result.setCookies).toHaveLength(allow ? 1 : 0)
  expect(result.requestHeaders.get('cookie')).not.toContain(value)
  const unit = readSignedUnit(result.requestHeaders, rt)
  if (allow) {
    expect(unit).toMatchObject({ issuedAtMs: now, renewedAtMs: now })
    expect(unit?.unitId).not.toBe('expired')
  } else expect(unit).toBeNull()
})

test('unit issuance limiting applies only to requests that would mint a unit', async () => {
  const rateLimitUnit = vi.fn(() => true), rt = runtime(manifest(), { rateLimitUnit })
  const req = request()
  expect((await resolveExperiments(req, rt)).setCookies).toHaveLength(1)
  await resolveExperiments(signedRequest(), rt)
  await resolveExperiments(request('/api/xp/events'), rt)
  await resolveExperiments(request(), runtime(manifest(), { rateLimitUnit, cookie: { consent: () => false } }))
  expect(rateLimitUnit).toHaveBeenCalledExactlyOnceWith(req)
})
test.each(['consent accepted', 'landing outside the matcher', 'prefetched landing', 'refresh after consent'])(
  'the first eligible App Router request enrolls the visitor after %s', async scenario => {
    const m = manifest()
    const rateLimitUnit = vi.fn(() => true)
    const rt = runtime(m, { rateLimitUnit, cookie: { consent: req => req.cookies.get('consent')?.value === 'yes' } })
    const proxy = createExperimentProxy(rt)
    const serve = (req: NextRequest) => req.nextUrl.pathname.startsWith('/tested') ? proxy(req) : NextResponse.next()
    const landing = await serve(request(scenario === 'landing outside the matcher' ? '/landing' : '/tested', {
      headers: scenario === 'prefetched landing' ? { cookie: 'consent=yes', 'sec-purpose': 'prefetch;prerender' } : {},
    }))
    expect(landing.headers.get('set-cookie')).toBeNull()
    expect(rateLimitUnit).not.toHaveBeenCalled()

    const req = request(scenario === 'refresh after consent' ? '/tested' : '/tested/next', {
      headers: { ...rscHeaders, cookie: 'consent=yes' },
    })
    const response = await serve(req)
    const cookie = response.cookies.get('xp_id')!
    expect(response.headers.get('set-cookie')).toContain(`xp_id=${cookie.value}`)
    const forwarded = new Headers({ cookie: response.headers.get('x-middleware-request-cookie')! })
    expect(forwarded.get('cookie')).toBe(`consent=yes; xp_id=${cookie.value}`)
    const id = readSignedUnit(forwarded, rt)!.unitId
    const headerValue = response.headers.get('x-middleware-request-x-xp-assignments')!
    expect(header.decodeAssignmentsHeader(headerValue, { secrets, manifest: m, visitorId: id })?.bySlug.hero?.exposable).toBe(true)

    const next = await resolveExperiments(request('/tested/following', { headers: { ...rscHeaders, cookie: `consent=yes; xp_id=${cookie.value}` } }), rt)
    expect(next.setCookies).toEqual([])
    expect(readSignedUnit(next.requestHeaders, rt)?.unitId).toBe(id)
    expect(rateLimitUnit).toHaveBeenCalledExactlyOnceWith(req)
  },
)
const appRouterRequests: Array<{ name: string; headers: Record<string, string>; issuesVisitorId?: boolean }> = [
  { name: 'soft navigation', headers: rscHeaders, issuesVisitorId: true },
  { name: 'unmarked full prefetch', headers: rscHeaders, issuesVisitorId: true },
  { name: 'loading-boundary prefetch', headers: { ...rscHeaders, 'next-router-prefetch': '1' } },
  { name: 'runtime prefetch', headers: { ...rscHeaders, 'next-router-prefetch': '2' } },
  { name: 'runtime-shell prefetch', headers: { ...rscHeaders, 'next-router-prefetch': '3' } },
  { name: 'route-tree prefetch', headers: { ...fetchHeaders, rsc: '1', 'next-router-prefetch': '1', 'next-router-segment-prefetch': '/_tree' } },
  { name: 'segment prefetch', headers: { ...fetchHeaders, rsc: '1', 'next-router-prefetch': '1', 'next-router-segment-prefetch': '/_full' } },
  { name: 'HMR refresh', headers: { ...rscHeaders, 'next-hmr-refresh': '1' } },
]

test('adapter-stripped App Router requests skip issuance and warn once when Next-Url survives', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const rateLimitUnit = vi.fn(() => true), m = manifest()
  const rt = runtime(m, { rateLimitUnit })
  for (const path of ['/courses', '/api/catalog', '/data/catalog', '/photos/cover.webp']) {
    const result = await resolveExperiments(await adaptedRequest(path, fetchHeaders, true), rt)
    expect(result.setCookies, path).toEqual([])
  }
  const interceptedHeaders = { ...rscHeaders, 'next-url': '/courses' }
  const withoutNextUrl = await adaptedRequest('/courses/next?_rsc=hash', rscHeaders, false)
  expect((await resolveExperiments(withoutNextUrl, rt)).setCookies).toEqual([])
  const returning = await adaptedRequest('/courses/next?_rsc=hash', {
    ...interceptedHeaders, cookie: `xp_id=${encodeUnitCookie('returning', secrets)}`,
  }, false)
  expect((await resolveExperiments(returning, rt)).setCookies).toEqual([])
  const preserved = await adaptedRequest('/courses/next?_rsc=hash', interceptedHeaders, true)
  expect((await resolveExperiments(preserved, runtime(m))).setCookies).toHaveLength(1)
  expect(warning).not.toHaveBeenCalled()

  for (const { name, headers } of appRouterRequests) {
    const req = await adaptedRequest('/courses/next?_rsc=hash', { ...headers, 'next-url': '/courses' }, false)
    expect(req.nextUrl.search, name).toBe('')
    expect(Object.fromEntries(req.headers), name).toEqual({ ...fetchHeaders, 'next-url': '/courses' })
    const result = await resolveExperiments(req, runtime(m, { rateLimitUnit }))
    expect(result.setCookies, name).toEqual([])
    expect(result.requestCookies, name).toEqual([])
    expect(decode(result, m).bySlug.hero, name).toMatchObject({ arm: 'control', exposable: false })
    expect(warning).toHaveBeenCalledExactlyOnceWith('[payload-experiments] Next.js may be stripping App Router headers. Set skipProxyUrlNormalize: true in your Next.js config. Without it, visitors who follow in-site links or continue after consent without a full page load wait until their next full page load to enroll in tests.')
  }
  expect(rateLimitUnit).not.toHaveBeenCalled()
})

test.each(appRouterRequests)('adapter-preserved $name classifies issuance with _rsc in the URL', async ({ headers, issuesVisitorId }) => {
  const rateLimitUnit = vi.fn(() => true), m = manifest()
  const rt = runtime(m, { rateLimitUnit })
  const req = await adaptedRequest('/courses/next?_rsc=hash', headers, true)
  expect(req.nextUrl.search).toBe('?_rsc=hash')
  expect(Object.fromEntries(req.headers)).toEqual(headers)
  const result = await resolveExperiments(req, rt)
  if (issuesVisitorId) {
    expect(rateLimitUnit).toHaveBeenCalledExactlyOnceWith(req)
    expect(result.setCookies).toHaveLength(1)
    const id = readSignedUnit(result.requestHeaders, rt)!.unitId
    expect(decode(result, m, id).bySlug.hero).toMatchObject({ exposable: true })
  } else {
    expect(rateLimitUnit).not.toHaveBeenCalled()
    expect(result.setCookies).toEqual([])
    expect(result.requestCookies).toEqual([])
    expect(decode(result, m).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
  }
})

test('preserved _rsc leaves the assignment and verified page context intact', async () => {
  const m = manifest([page()]), rt = runtime(m)
  const value = encodeUnitCookie('visitor', secrets)
  const headers = { ...rscHeaders, cookie: `xp_id=${value}` }
  const withMarker = await adaptedRequest('/original?q=a%2Fb&_rsc=hash', headers, true)
  const withoutMarker = await adaptedRequest('/original?q=a%2Fb', headers, true)
  const results = await Promise.all([withMarker, withoutMarker].map(req => resolveExperiments(req, rt)))
  expect(results[0]!.requestHeaders.get('x-xp-request')).toBe(results[1]!.requestHeaders.get('x-xp-request'))
  expect(results[0]!.requestHeaders.get('x-xp-assignments')).toBe(results[1]!.requestHeaders.get('x-xp-assignments'))
  for (const result of results) {
    expect(decode(result, m, 'visitor').bySlug.hero).toMatchObject({ arm: 'variantA', exposable: true })
    expect(result.rewrite?.pathname).toBe('/variant')
    expect(result.rewrite?.searchParams.get('q')).toBe('a/b')
    const context = serverRequest(result.requestHeaders, secrets)
    expect(context).toMatchObject({ hasContext: true, consent: true })
    expect(context.request.method).toBe('GET')
    expect(context.request.nextUrl.pathname).toBe('/original')
    expect(context.request.nextUrl.search).toBe('?q=a%2Fb')
  }
  expect(results[0]!.rewrite?.searchParams.get('_rsc')).toBe('hash')
})

test('server action and Pages Router data requests leave issuance to the next eligible page request', async () => {
  const rateLimitUnit = vi.fn(() => true), rt = runtime(manifest(), { rateLimitUnit })
  const action = await adaptedRequest('/courses', { ...rscHeaders, 'next-action': 'action-id' }, true, 'POST')
  // An in-app action redirect forwards an RSC GET without the router state tree.
  const redirectRender = await adaptedRequest('/courses/next?_rsc=hash', { ...fetchHeaders, rsc: '1' }, true)
  const data = await adaptedRequest('/_next/data/build/courses.json', { 'x-nextjs-data': '1', accept: 'text/html' }, false)
  expect(data.nextUrl.pathname).toBe('/courses')
  for (const req of [action, redirectRender, data]) expect((await resolveExperiments(req, rt)).setCookies).toEqual([])
  const nextPage = request('/courses')
  expect((await resolveExperiments(nextPage, rt)).setCookies).toHaveLength(1)
  expect(rateLimitUnit).toHaveBeenCalledExactlyOnceWith(nextPage)
})

test('marked Next.js and browser prefetches leave the issuance budget unused', async () => {
  const rateLimitUnit = vi.fn(() => true), rt = runtime(manifest(), { rateLimitUnit })
  const markers: Record<string, string>[] = [
    { 'next-router-prefetch': '1' }, { 'next-router-prefetch': '2' }, { 'next-router-prefetch': '3' },
    { 'next-router-segment-prefetch': '/_tree' }, { 'x-middleware-prefetch': '1' },
    { 'next-test-fetch-priority': 'low' }, { 'sec-purpose': 'prefetch;prerender' },
    { 'sec-purpose': 'prerender' }, { purpose: 'prefetch' }, { 'x-moz': 'prefetch' },
  ]
  const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => markers.map(marker =>
    resolveExperiments(request(`/tested/${index}`, { headers: { ...rscHeaders, ...marker } }), rt),
  )).flat())
  expect(responses.every(result => result.setCookies.length === 0 && !result.requestHeaders.has('cookie'))).toBe(true)
  expect(rateLimitUnit).not.toHaveBeenCalled()
})
test('only the first document navigation mints a visitor ID during a parallel page load', async () => {
  const m = manifest()
  const rateLimitUnit = vi.fn(async () => true), rt = runtime(m, { rateLimitUnit })
  const document = request('/', { headers: { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } })
  const background = [
    request('/', { method: 'HEAD' }),
    request('/', { method: 'POST' }),
    request('/', { headers: { 'user-agent': 'Googlebot' } }),
    request('/', { headers: { ...rscHeaders, 'user-agent': 'Googlebot' } }),
    request('/', { headers: { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } }),
    request('/', { headers: { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' } }),
    request('/', { headers: { rsc: '1' } }),
    request('/', { headers: { ...rscHeaders, 'next-hmr-refresh': '1' } }),
    request('/', { headers: { ...rscHeaders, 'next-router-prefetch': '1' } }),
    request('/', { headers: { rsc: '1', 'next-router-prefetch': '1', 'next-router-segment-prefetch': '/_full' } }),
    request('/', { headers: { ...rscHeaders, 'sec-fetch-site': 'cross-site' } }),
    request('/', { headers: { ...rscHeaders, 'sec-fetch-dest': 'image' } }),
    request('/', { headers: { ...rscHeaders, 'sec-fetch-mode': 'no-cors' } }),
    request('/', { headers: { 'next-router-prefetch': '1' } }),
    request('/', { headers: { 'next-router-segment-prefetch': '/_tree' } }),
    request('/', { headers: { 'x-middleware-prefetch': '1' } }),
    request('/', { headers: { 'sec-purpose': 'prefetch;prerender' } }),
    request('/', { headers: { purpose: 'prefetch' } }),
    request('/', { headers: { 'x-moz': 'prefetch' } }),
    request('/', { headers: { accept: '*/*, text/html;q=0' } }),
    new NextRequest('https://example.com/'),
  ]
  const [first, ...others] = await Promise.all([document, ...background].map(req => resolveExperiments(req, rt)))
  expect(rateLimitUnit).toHaveBeenCalledExactlyOnceWith(document)
  expect(first!.setCookies).toHaveLength(1)
  const id = readSignedUnit(first!.requestHeaders, rt)!.unitId
  expect(decode(first!, m, id).bySlug.hero!.exposable).toBe(true)
  for (const result of others) {
    expect(result.setCookies).toEqual([])
    expect(readSignedUnit(result.requestHeaders, rt)).toBeNull()
    expect(decode(result, m).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
  }
  const rsc = await resolveExperiments(request('/', { headers: { ...rscHeaders, cookie: `xp_id=${first!.setCookies[0]!.value}` } }), rt)
  expect(rsc.setCookies).toEqual([])
  expect(readSignedUnit(rsc.requestHeaders, rt)?.unitId).toBe(id)
  expect(decode(rsc, m, id).bySlug.hero).toEqual(decode(first!, m, id).bySlug.hero)
  expect(rateLimitUnit).toHaveBeenCalledOnce()
})
test.each([undefined, '2027-01-01'])('both legacy cookie formats use normal issuance starting at the UTC cutoff (%s)', async legacyCutoff => {
  const cutoff = Date.parse(legacyCutoff ?? '2028-01-07')
  vi.useFakeTimers().setSystemTime(cutoff - 1)
  const rateLimitUnit = vi.fn(() => true), rt = runtime(manifest(), { rateLimitUnit, cookie: { legacyCutoff } })
  const req = request('/', { headers: { cookie: `xp_id=returning.${sign('xp:unit:returning', secrets)}` } })
  const before = await resolveExperiments(req, rt)
  expect(readSignedUnit(before.requestHeaders, rt)).toMatchObject({ unitId: 'returning', issuedAtMs: 'legacy' })
  const upgraded = request('/', { headers: { ...rscHeaders, cookie: `xp_id=${before.setCookies[0]!.value}` } })
  const kept = await resolveExperiments(upgraded, rt)
  expect(kept.setCookies).toEqual([])
  expect(readSignedUnit(kept.requestHeaders, rt)).toMatchObject({ unitId: 'returning', issuedAtMs: 'legacy' })
  expect(rateLimitUnit).not.toHaveBeenCalled()

  vi.setSystemTime(cutoff)
  for (const expiredRequest of [req, upgraded]) {
    const after = await resolveExperiments(expiredRequest, rt)
    expect(after.setCookies).toHaveLength(1)
    const replacement = readSignedUnit(after.requestHeaders, rt)!
    expect(replacement).toMatchObject({ issuedAtMs: cutoff, renewedAtMs: cutoff })
    expect(replacement.unitId).not.toBe('returning')
    const next = await resolveExperiments(request('/', { headers: after.requestHeaders }), rt)
    expect(next.setCookies).toEqual([])
    expect(readSignedUnit(next.requestHeaders, rt)).toEqual(replacement)
  }
  expect(rateLimitUnit.mock.calls).toEqual([[req], [upgraded]])
})
test('validates a manually constructed runtime before handling a page', async () => {
  const rt = runtime()
  await expect(resolveExperiments(request(), { ...rt, cookie: { ...rt.cookie, maxAgeDays: 401 } })).rejects.toThrow('cookie.maxAgeDays')
})
test('consent false mints nothing and serves non-exposable control', async () => {
  const m = manifest(), result = await resolveExperiments(request(), runtime(m, { cookie: { consent: () => false } }))
  expect(result.setCookies).toEqual([])
  expect(result.requestCookies).toEqual([])
  expect(result.requestHeaders.has('cookie')).toBe(false)
  expect(decode(result, m).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
})
test.each(['xp_id', 'custom_id'])('consent refusal runs before reading %s and removes every forwarded identifier', async name => {
  const m = manifest([page()]), req = request('/original', { headers: {
    cookie: `other=keep%3Bencoded; ${name}=${encodeUnitCookie('visitor', secrets)}; ${name}=duplicate`,
  } })
  const verify = vi.spyOn(cookies, 'readSignedUnit'), mint = vi.spyOn(cookies, 'mintUnitId')
  const consent = vi.fn(() => false)
  const result = await resolveExperiments(req, runtime(m, { cookie: { name, consent } }))
  expect(consent).toHaveBeenCalledExactlyOnceWith(req)
  expect(verify).not.toHaveBeenCalled()
  expect(mint).not.toHaveBeenCalled()
  expect(result.requestHeaders.get('cookie')).toBe('other=keep%3Bencoded')
  expect(result.requestCookies).toEqual([])
  expect(result.setCookies).toEqual([])
  expect(result.rewrite?.pathname).toBe('/original')
  expect(decode(result, m).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
})
test('consent false removes user identity and signs every user/session experiment as control!', async () => {
  const m = manifest([
    experiment({ unitType: 'user', deferrable: true }),
    experiment({ slug: 'session', deferrable: true, targeting: [rule('loggedIn', 'eq', true)] }),
  ])
  const assign = vi.spyOn(assignment, 'assign')
  const result = await resolveExperiments(signedRequest(), runtime(m, {
    cookie: { consent: () => false }, getUnit: () => ({ userId: 'user-1', attributes: {}, sessionUnknown: true }),
  }))
  expect(assign).not.toHaveBeenCalled()
  const decoded = decode(result, m)
  expect(decoded.deferred).toEqual([])
  expect(Object.values(decoded.bySlug)).toHaveLength(2)
  expect(Object.values(decoded.bySlug).every(entry => entry.arm === 'control' && !entry.exposable)).toBe(true)
  expect(result.requestHeaders.has('cookie')).toBe(false)
})
test('consent refusal suppresses preview forcing but still rewrites archived winners', async () => {
  const m = manifest([page()])
  m.archivedPages['/archived'] = { slug: 'archived', winnerPath: '/winner' }
  const token = signPreviewToken({ e: 'e1', a: 'variantA', p: 1, exp: Math.floor(Date.now() / 1000) + 60 }, secrets)
  const rt = runtime(m, { cookie: { consent: () => false } })
  const result = await resolveExperiments(signedRequest(`/original?xp_preview=${token}`), rt)
  expect(decode(result, m).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
  expect(result.rewrite?.pathname).toBe('/original')
  expect(decode(result, m).preview).toBe(true)
  expect(result.responseHeaders?.get('cache-control')).toBe('no-store')
  expect((await resolveExperiments(signedRequest('/archived'), rt)).rewrite?.pathname).toBe('/winner')
})

const consentCases = ['no cookie', 'valid xp_id', 'user unit'] as const
const consentContent = ['running test', 'decided block', 'decided page', 'decided rollout', 'archived page', 'live on archived path'] as const
test.each(consentCases.flatMap(identity => consentContent.map(content => ({ identity, content }))))(
  'consent false: $identity serves $content without assignment or exposure', async ({ identity, content }) => {
    const unitType = identity === 'user unit' ? 'user' : 'visitor'
    const e = content === 'decided page' ? page({ status: 'decided', winnerArm: 'variantA' })
      : content === 'live on archived path' ? page()
      : experiment({ unitType, ...(content === 'decided block' || content === 'decided rollout' ? {
        kind: 'block', flagPoint: 'hero-point', status: 'decided', winnerArm: 'variantA',
        ...(content === 'decided rollout' ? { phaseKind: 'rollout', holdoutKey: 'holdout', arms: [
          { key: 'control', kind: 'control', weight: 0 },
          { key: 'variantA', kind: 'variant', weight: 90, params: { title: 'Winner' } },
          { key: 'holdout', kind: 'holdout', weight: 10 },
        ] } : { arms: [
          { key: 'control', kind: 'control', weight: 50, slot: 'control' },
          { key: 'variantA', kind: 'variant', weight: 50, slot: 'variantA', params: { title: 'Winner' } },
        ] }),
      } : {}) })
    const m = manifest(content === 'archived page' ? [] : [e])
    m.archivedPages['/original'] = { slug: 'old', winnerPath: '/archived-winner' }
    const pageRequest = content === 'decided page' || content === 'archived page' || content === 'live on archived path'
    const path = pageRequest ? '/original?q=1' : '/'
    const req = request(path, { headers: { cookie: identity === 'no cookie' ? 'other=keep'
      : `other=keep; xp_id=${encodeUnitCookie('visitor', secrets)}` } })
    const assign = vi.spyOn(assignment, 'assign')
    const verify = vi.spyOn(cookies, 'readSignedUnit'), mint = vi.spyOn(cookies, 'mintUnitId')
    const result = await resolveExperiments(req, runtime(m, {
      cookie: { consent: () => false },
      getUnit: () => ({ userId: identity === 'user unit' ? 'user-1' : undefined, attributes: {} }),
    }))
    expect(assign).not.toHaveBeenCalled()
    expect(verify).not.toHaveBeenCalled()
    expect(mint).not.toHaveBeenCalled()
    expect(result.requestHeaders.get('cookie')).toBe('other=keep')
    expect(result.requestCookies).toEqual([])
    expect(result.setCookies).toEqual([])
    const decoded = decode(result, m)
    expect(decoded.visitorId).toBeUndefined()
    expect(decoded.userId).toBeUndefined()
    expect(decoded.deferred).toEqual([])
    expect(Object.values(decoded.bySlug).every(entry => !entry.exposable)).toBe(true)
    expect(Object.values(decoded.flagPoints).every(entry => !entry.exposable)).toBe(true)
    if (content === 'archived page') expect(decoded.bySlug).toEqual({})
    else {
      const arm = content === 'decided block' || content === 'decided page' ? 'variantA' : 'control'
      expect(decoded.bySlug.hero).toMatchObject({ arm, exposable: false })
      expect(result.requestHeaders.get('x-xp-assignments')).toContain(`hero=${arm}!`)
    }
    if (content === 'decided block') expect(decoded.flagPoints['hero-point']).toMatchObject({
      arm: 'variantA', params: { title: 'Winner' }, exposable: false,
    })
    expect(result.rewrite?.href).toBe(content === 'decided page' ? 'https://example.com/variant?q=1'
      : content === 'archived page' ? 'https://example.com/archived-winner?q=1'
      : content === 'live on archived path' ? 'https://example.com/original?q=1' : undefined)
  },
)

test.each([
  { targeting: [rule('path', 'eq', '/landing')], path: '/landing?q=1', winner: true },
  { targeting: [rule('path', 'eq', '/landing')], path: '/other', winner: false },
  { targeting: [rule('device', 'eq', 'mobile')], winner: true },
  { targeting: [rule('device', 'eq', 'desktop')], winner: false },
  { targeting: [rule('missing', 'eq', 'value')], winner: false },
  { targeting: [rule('userId', 'eq', 'user-1')], winner: false },
  { targeting: [rule('visitorId', 'eq', 'visitor')], winner: false },
  { targeting: [rule('loggedIn', 'eq', true)], sessionUnknown: true, winner: false },
  { targeting: [rule('staff', 'eq', false)], sessionUnknown: true, winner: false },
])('consent-false decided winners respect available targeting: %j', async ({ targeting, path, sessionUnknown, winner }) => {
  const m = manifest([experiment({ status: 'decided', winnerArm: 'variantA', targeting, coverage: 0, layer: { slug: 'layer', slices: [] } })])
  const assign = vi.spyOn(assignment, 'assign')
  const result = await resolveExperiments(signedRequest(path ?? '/'), runtime(m, {
    cookie: { consent: () => false },
    getUnit: () => ({ userId: 'user-1', sessionUnknown, attributes: {
      device: 'mobile', path: '/wrong', userId: 'user-1', visitorId: 'visitor', loggedIn: true, staff: false,
    } }),
  }))
  expect(assign).not.toHaveBeenCalled()
  expect(decode(result, m).bySlug.hero).toMatchObject({ arm: winner ? 'variantA' : 'control', exposable: false })
})
test.each(['sync', 'async'])('getUnit %s error logs once and defers unknown sessions', async mode => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const m = manifest([
    experiment({ slug: 'session', deferrable: true, targeting: [rule('loggedIn', 'eq', true)] }),
    experiment(),
  ])
  const getUnit = mode === 'sync' ? () => { throw new Error('malformed session') }
    : async () => { throw new Error('malformed session') }
  const result = await resolveExperiments(signedRequest(), runtime(m, { getUnit }))
  expect(error).toHaveBeenCalledTimes(1)
  expect(decode(result, m, 'visitor')).toMatchObject({ sessionUnknown: true, deferred: ['session'], bySlug: { hero: { exposable: true } } })
})
test('consent error logs once, processes no identifier and serves control for user experiments', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const verify = vi.spyOn(cookies, 'readSignedUnit'), m = manifest([experiment({ unitType: 'user' })])
  const result = await resolveExperiments(signedRequest(), runtime(m, {
    cookie: { consent: () => { throw new Error('malformed consent') } },
    getUnit: () => ({ userId: 'user-1', attributes: {} }),
  }))
  expect(error).toHaveBeenCalledTimes(1)
  expect(verify).not.toHaveBeenCalled()
  expect(result.requestHeaders.has('cookie')).toBe(false)
  expect(result.setCookies).toEqual([])
  expect(decode(result, m).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
})
test('assign error logs once, signs all controls, suppresses preview forcing and every rewrite', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const m = manifest([page(), experiment({ id: 'broken', slug: 'broken', seed: 'invalid-seed' })])
  m.archivedPages['/archived'] = { slug: 'archived', winnerPath: '/winner' }
  const token = signPreviewToken({ e: 'e1', a: 'variantA', p: 1, exp: Math.floor(Date.now() / 1000) + 60 }, secrets)
  const rt = runtime(m)
  const result = await resolveExperiments(signedRequest(`/original?xp_preview=${token}`), rt)
  expect(error).toHaveBeenCalledTimes(1)
  const decoded = decode(result, m, 'visitor')
  expect(Object.values(decoded.bySlug)).toHaveLength(2)
  expect(Object.values(decoded.bySlug).every(entry => entry.arm === 'control' && !entry.exposable)).toBe(true)
  expect(decoded.deferred).toEqual([])
  expect(result.rewrite).toBeUndefined()
  expect((await resolveExperiments(signedRequest('/archived'), rt)).rewrite).toBeUndefined()
  expect(error).toHaveBeenCalledTimes(2)
})
test.each(['http:', 'https:'])('cookie attributes use Secure only on https (%s)', async protocol => {
  const result = await resolveExperiments(new NextRequest(`${protocol}//example.com/`, { headers: { accept: 'text/html' } }), runtime(manifest(), {
    cookie: { name: 'custom_id', maxAgeDays: 30, domain: '.example.com' },
  }))
  expect(result.setCookies[0]).toMatchObject({ name: 'custom_id', httpOnly: true, sameSite: 'lax', path: '/', maxAge: 30 * 86400, domain: '.example.com' })
  expect(result.setCookies[0]!.secure).toBe(protocol === 'https:' ? true : undefined)
  expect(result.requestHeaders.get('cookie')).toContain('custom_id=')
})
test('signed header matches stats for 100 units including units outside allocation', async () => {
  const e = experiment({ coverage: 0.5 }), m = manifest([e]), rt = runtime(m)
  const seen = new Set<string>()
  for (let i = 0; i < 100; i++) {
    const id = `visitor-${i}`, result = await resolveExperiments(signedRequest('/', id), rt)
    const index = assignArm({ seed: e.seed, unitId: id, weights: e.arms.map(arm => arm.weight), coverage: e.coverage })
    const expected = { arm: index === -1 ? 'control' : e.arms[index]!.key, exposable: index !== -1 }
    expect(decode(result, m, id).bySlug.hero).toMatchObject(expected)
    seen.add(`${expected.arm}:${expected.exposable}`)
  }
  expect(seen.size).toBe(3)
})
test('40 experiments fit within 1 KB and hashed slugs decode', async () => {
  const m = manifest(Array.from({ length: 40 }, (_, i) => experiment({ id: i, slug: `experiment-with-a-long-name-${i}` })))
  const result = await resolveExperiments(signedRequest(), runtime(m))
  const value = result.requestHeaders.get('x-xp-assignments')!
  expect(Buffer.byteLength(value)).toBeLessThanOrEqual(1024)
  expect(value).toContain('#')
  expect(Object.keys(decode(result, m, 'visitor').bySlug)).toHaveLength(40)
})
test.each(['staff', 'bot', 'sessionUnknown'] as const)('%s sets its signed flag', async flag => {
  const m = manifest(), req = signedRequest()
  if (flag === 'bot') req.headers.set('user-agent', 'Googlebot')
  const result = await resolveExperiments(req, runtime(m, {
    getUnit: () => ({ attributes: { staff: flag === 'staff' }, sessionUnknown: flag === 'sessionUnknown' }),
  }))
  const decoded = decode(result, m, 'visitor')
  expect(decoded[flag]).toBe(true)
  expect(result.requestHeaders.get('x-xp-assignments')!.split('.')[2]).toBe({ staff: 's', bot: 'b', sessionUnknown: 'u' }[flag])
  expect(decoded.bySlug.hero!.exposable).toBe(flag === 'sessionUnknown')
})
test('HEAD is assigned without exposure', async () => {
  const m = manifest(), result = await resolveExperiments(request('/', { method: 'HEAD', headers: { cookie: `xp_id=${encodeUnitCookie('visitor', secrets)}` } }), runtime(m))
  expect(decode(result, m, 'visitor').bySlug.hero!.exposable).toBe(false)
})
test('defers missing user ids and unknown session targeting; ordinary deferrable visitors still assign', async () => {
  const m = manifest([
    experiment({ slug: 'user', unitType: 'user', deferrable: true }),
    experiment({ slug: 'session', deferrable: true, targeting: [rule('loggedIn', 'eq', true)] }),
    experiment({ slug: 'visitor', deferrable: true }),
  ])
  const result = await resolveExperiments(signedRequest(), runtime(m, { getUnit: async () => ({ attributes: {}, sessionUnknown: true }) }))
  expect(decode(result, m, 'visitor')).toMatchObject({ deferred: ['user', 'session'], bySlug: { visitor: { exposable: true } } })
  expect(result.requestHeaders.get('x-xp-assignments')).toContain('?user;?session')
  const known = await resolveExperiments(signedRequest(), runtime(m, { getUnit: () => ({ userId: 'user-1', attributes: { loggedIn: true } }) }))
  expect(decode(known, m, 'visitor', 'user-1').deferred).toEqual([])
})
test('adds pathname without query over host attributes before targeting', async () => {
  const m = manifest([experiment({ targeting: [rule('path', 'eq', '/landing')] })])
  const rt = runtime(m, { getUnit: () => ({ attributes: { path: '/wrong' } }) })
  expect(decode(await resolveExperiments(signedRequest('/landing?q=1'), rt), m, 'visitor').bySlug.hero!.exposable).toBe(true)
  expect(decode(await resolveExperiments(signedRequest('/elsewhere'), rt), m, 'visitor').bySlug.hero!.exposable).toBe(false)
})
test.each(['/original', '/variant'])('page request %s rewrites to assigned arm and preserves query', async path => {
  const result = await resolveExperiments(signedRequest(`${path}?q=1`), runtime(manifest([page()])))
  expect(result.rewrite?.href).toBe('https://example.com/variant?q=1')
})
test.each(['live', 'fallback', 'archived'])('%s rewrite preserves basePath, locale and query while matching nextUrl.pathname', async mode => {
  const m = manifest(mode === 'archived' ? [] : [page()])
  if (mode === 'fallback') m.experiments[0]!.arms[1]!.pageTarget = undefined
  if (mode === 'archived') m.archivedPages['/original'] = { slug: 'archived', winnerPath: '/winner' }
  const req = new NextRequest('https://example.com/base/fr/original?q=1', {
    headers: { cookie: `xp_id=${encodeUnitCookie('visitor', secrets)}` },
    nextConfig: { basePath: '/base', i18n: { locales: ['en', 'fr'], defaultLocale: 'en' } },
  })
  expect(req.nextUrl.pathname).toBe('/original')
  const result = await resolveExperiments(req, runtime(m))
  expect(result.rewrite?.href).toBe(`https://example.com/base/fr/${mode === 'live' ? 'variant' : mode === 'fallback' ? 'original' : 'winner'}?q=1`)
  expect(req.nextUrl.pathname).toBe('/original')
})
test('holdout page assignment serves the control page and remains measurable', async () => {
  const m = manifest([page({ arms: [
    { key: 'control', kind: 'control', weight: 0, pageTarget: '/original' }, { key: 'holdout', kind: 'holdout', weight: 100 },
  ] })])
  const result = await resolveExperiments(signedRequest('/original'), runtime(m))
  expect(result.rewrite?.pathname).toBe('/original')
  expect(decode(result, m, 'visitor').bySlug.hero).toMatchObject({ arm: 'holdout', exposable: true })
})
test('a deferred page serves control and signs control! instead of permitting later variant exposure', async () => {
  const m = manifest([
    page({ deferrable: true, targeting: [rule('loggedIn', 'eq', true)] }),
    experiment({ slug: 'other', unitType: 'user', deferrable: true }),
  ])
  const result = await resolveExperiments(signedRequest('/original'), runtime(m, {
    getUnit: () => ({ attributes: {}, sessionUnknown: true }),
  }))
  expect(result.rewrite?.pathname).toBe('/original')
  expect(decode(result, m, 'visitor')).toMatchObject({
    sessionUnknown: true, deferred: ['other'], bySlug: { hero: { arm: 'control', exposable: false } },
  })
  expect(result.requestHeaders.get('x-xp-assignments')).toContain('hero=control!')
})
test.each([undefined, 'https://elsewhere.com/steal', '//elsewhere.com/steal', '/\\elsewhere.com/steal', 'http://['])('unresolvable assigned page %s falls back to control before header signing', async target => {
  const e = page(); e.arms[1]!.pageTarget = target
  const m = manifest([e]), result = await resolveExperiments(signedRequest('/original'), runtime(m))
  expect(result.rewrite?.pathname).toBe('/original')
  expect(decode(result, m, 'visitor').bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
})
test('archived control and losing paths rewrite to winner; live page experiment wins', async () => {
  const m = manifest([])
  m.archivedPages = { '/original': { slug: 'old', winnerPath: '/winner' }, '/loser': { slug: 'old', winnerPath: '/winner' } }
  const rt = runtime(m)
  for (const path of ['/original', '/loser']) {
    const result = await resolveExperiments(signedRequest(path), rt)
    expect(result.rewrite?.pathname).toBe('/winner')
    expect(decode(result, m, 'visitor').bySlug).toEqual({})
  }
  const live = { ...m, experiments: [page()] }
  expect((await resolveExperiments(signedRequest('/original'), runtime(live))).rewrite?.pathname).toBe('/variant')
  expect((await resolveExperiments(signedRequest('/unrelated'), rt)).rewrite).toBeUndefined()
})
test.each(['running', 'decided'] as const)('valid preview for %s forces arm, p flag, no exposures and no-store', async status => {
  const m = manifest([experiment({ status, ...(status === 'decided' ? { winnerArm: 'variantA' } : {}), arms: [
    { key: 'control', kind: 'control', weight: 100 }, { key: 'variantA', kind: 'variant', weight: 0 },
  ] }), experiment({ id: 'other', slug: 'other' })])
  const token = signPreviewToken({ e: 'e1', a: 'variantA', p: 1, exp: Math.floor(Date.now() / 1000) + 60 }, secrets)
  const result = await resolveExperiments(signedRequest(`/?xp_preview=${token}`), runtime(m))
  const decoded = decode(result, m, 'visitor')
  expect(decoded.preview).toBe(true)
  expect(decoded.bySlug.hero!.arm).toBe('variantA')
  expect(Object.values(decoded.bySlug).every(entry => !entry.exposable)).toBe(true)
  expect(result.requestHeaders.get('x-xp-assignments')!.split('.')[2]).toBe('p')
  expect(result.responseHeaders?.get('cache-control')).toBe('no-store')
})
test('an off-schedule preview stays on control and suppresses other exposures', async () => {
  const m = manifest([{ ...page(), active: { to: '2026-12-04T16:00:00.000Z', tz: 'UTC', windows: [] } },
    experiment({ id: 'other', slug: 'other' })])
  const now = new Date('2026-12-04T16:00:00.000Z')
  const seconds = now.getTime() / 1000
  const token = signPreviewToken({ e: 'e1', a: 'variantA', p: 1, exp: seconds + 60 }, secrets, seconds)
  const result = await resolveExperiments(signedRequest(`/original?xp_preview=${token}`), { ...runtime(m), now: () => now })
  expect(result.rewrite).toBeUndefined()
  expect(decode(result, m, 'visitor')).toMatchObject({ preview: true,
    bySlug: { hero: { arm: 'control', exposable: false }, other: { exposable: false } } })
})
test.each(['tampered', 'expired', 'phase', 'experiment', 'arm'])('invalid preview %s is ignored', async invalid => {
  const now = Math.floor(Date.now() / 1000), m = manifest()
  let token = signPreviewToken({ e: invalid === 'experiment' ? 'missing' : 'e1', a: invalid === 'arm' ? 'variantC' : 'variantA', p: invalid === 'phase' ? 2 : 1, exp: now + 60 }, secrets)
  if (invalid === 'tampered') token += 'x'
  const rt = { ...runtime(m), now: () => new Date((now + (invalid === 'expired' ? 61 : 0)) * 1000) }
  const result = await resolveExperiments(signedRequest(`/?xp_preview=${token}`), rt)
  expect(decode(result, m, 'visitor').preview).toBe(false)
  if (invalid === 'tampered' || invalid === 'expired') expect(result.responseHeaders).toBeUndefined()
  else expect(result.responseHeaders?.get('cache-control')).toBe('no-store')
})
test.each(['/admin', '/admin/collections', '/_next', '/_next/static/a', '/api', '/api/xp/events', '/logo.png', '/assets/file.woff2'])('skip %s strips xp headers and calls no adapters', async path => {
  const loadManifest = vi.fn(), getUnit = vi.fn(), req = request(path, { headers: { 'x-xp-request': 'attacker', 'x-xp-anything': 'attacker', 'x-xp-assignments': 'attacker', cookie: 'other=keep' } })
  const result = await resolveExperiments(req, runtime(manifest(), { loadManifest, getUnit }))
  const expected = new Headers(req.headers)
  expected.delete('x-xp-request')
  expected.delete('x-xp-anything')
  expected.delete('x-xp-assignments')
  expect([...result.requestHeaders]).toEqual([...expected])
  expect(result.setCookies).toEqual([])
  expect(result.requestCookies).toEqual([])
  expect(result.rewrite).toBeUndefined()
  expect(loadManifest).not.toHaveBeenCalled()
  expect(getUnit).not.toHaveBeenCalled()
})
test.each('js mjs css map png jpg jpeg gif webp avif svg ico woff woff2 ttf otf eot txt xml json pdf webmanifest mp4 webm mp3 wav'.split(' '))('only an explicit final asset extension is skipped (%s)', extension => {
  expect(skipPath(`/assets/file.${extension}`, '/api')).toBe(true)
  expect(skipPath(`/assets/file.${extension.toUpperCase()}`, '/api')).toBe(true)
  expect(skipPath(`/assets/file.${extension}/page`, '/api')).toBe(false)
})
test.each(['/blog/v1.2', '/users/john.doe', '/docs/v2.0.1/intro'])('dotted page route %s still assigns experiments', async path => {
  const result = await resolveExperiments(request(path), runtime())
  expect(result.setCookies).toHaveLength(1)
  expect(result.requestHeaders.has('x-xp-assignments')).toBe(true)
})
test.each(['', '/'])('API prefix %j never skips every route', async apiRoute => {
  const result = await resolveExperiments(request('/pricing'), runtime(manifest(), { apiRoute }))
  expect(result.setCookies).toHaveLength(1)
  expect(result.requestHeaders.has('x-xp-assignments')).toBe(true)
})
test('skip respects custom API prefix and segment boundaries', async () => {
  const rt = runtime(manifest(), { apiRoute: '/backend/' })
  expect((await resolveExperiments(request('/backend/xp/events'), rt)).setCookies).toEqual([])
  expect((await resolveExperiments(request('/backendish'), rt)).setCookies).toHaveLength(1)
  expect((await resolveExperiments(request('/administrator'), rt)).setCookies).toHaveLength(1)
})
test('cache is shared per runtime, isolated across runtimes, and uses the last good manifest on refresh failure', async () => {
  vi.useFakeTimers()
  const m = manifest(), loadManifest = vi.fn().mockResolvedValueOnce(m).mockRejectedValueOnce(new Error('offline'))
  const rt = runtime(m, { loadManifest })
  await Promise.all([resolveExperiments(signedRequest(), rt), resolveExperiments(signedRequest(), rt)])
  expect(loadManifest).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(30_001)
  const result = await resolveExperiments(signedRequest(), rt)
  expect(decode(result, m, 'visitor').bySlug.hero!.exposable).toBe(true)
  expect(loadManifest).toHaveBeenCalledTimes(2)
  expect(loadManifest).toHaveBeenLastCalledWith({ ifRevision: m.revision })
  const other = manifest([])
  expect(decode(await resolveExperiments(signedRequest(), runtime(other)), other, 'visitor').bySlug).toEqual({})
})
test.each(['no loader', 'null', 'failure', 'slow'])('cold start (%s) contains no exposable assignments and never rewrites', async mode => {
  vi.useFakeTimers()
  const m = manifest([page()])
  const loadManifest = mode === 'no loader' ? undefined : mode === 'null' ? async () => null
    : mode === 'failure' ? async () => { throw new Error('offline') } : () => new Promise<Manifest>(() => {})
  const pending = resolveExperiments(signedRequest('/original'), runtime(m, { loadManifest }))
  await vi.advanceTimersByTimeAsync(1500)
  const result = await pending
  expect(result.rewrite).toBeUndefined()
  // Without a manifest no slugs are known; absence means non-exposable control to the server.
  const empty = { ...manifest([]), revision: 0 }
  expect(decode(result, empty, 'visitor').bySlug).toEqual({})
  await vi.advanceTimersByTimeAsync(5000)
})
test('encoder overflow omits the header without failing the request', async () => {
  vi.spyOn(header, 'encodeAssignmentsHeader').mockImplementation(() => { throw new RangeError('over budget') })
  const result = await resolveExperiments(request('/', { headers: { 'x-xp-assignments': 'attacker' } }), runtime())
  expect(result.requestHeaders.has('x-xp-assignments')).toBe(false)
  expect(result.setCookies).toHaveLength(1)
})
test('apply copies cookies and response headers onto the same response', () => {
  const response = NextResponse.next(), result: ExperimentsProxyResult = {
    requestHeaders: new Headers(), requestCookies: [], setCookies: [{ name: 'xp_id', value: 'signed', httpOnly: true, path: '/' }],
    responseHeaders: new Headers({ 'cache-control': 'no-store' }),
  }
  response.headers.set('x-host', 'keep')
  expect(applyExperiments(response, result)).toBe(response)
  expect(response.cookies.get('xp_id')?.value).toBe('signed')
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('x-host')).toBe('keep')
})
test('wrapper forwards the cookie/header and sets response cookies on NextResponse.next', async () => {
  const response = await createExperimentProxy(runtime())(request())
  const cookie = response.cookies.get('xp_id')!
  expect(readSignedUnit(new Headers({ cookie: `xp_id=${cookie.value}` }), runtime())?.unitId).toBeTruthy()
  expect(response.headers.get('x-middleware-next')).toBe('1')
  expect(response.headers.get('x-middleware-request-cookie')).toBe(`xp_id=${cookie.value}`)
  expect(response.headers.get('x-middleware-request-x-xp-assignments')).toBeTruthy()
})
test('wrapper rewrites with forwarded headers and applies preview no-store', async () => {
  const token = signPreviewToken({ e: 'e1', a: 'variantA', p: 1, exp: Math.floor(Date.now() / 1000) + 60 }, secrets)
  const response = await createExperimentProxy(runtime(manifest([page()])))(request(`/original?xp_preview=${token}`))
  expect(new URL(response.headers.get('x-middleware-rewrite')!).pathname).toBe('/variant')
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('x-middleware-request-cookie')).toContain('xp_id=')
  expect(response.cookies.has('xp_id')).toBe(true)
})


test.each([true, false])('request context is signed with current key and raw path/search (consent %s)', async consent => {
  const rt = runtime(manifest(), { secret: ['new-proxy-test-only-experiments-signing-key', ...secrets], cookie: { consent: () => consent } })
  const result = await resolveExperiments(request('/courses/x/?q=a%2Fb'), rt)
  const value = result.requestHeaders.get('x-xp-request')!
  const message = `GET|/courses/x/?q=a%2Fb|${consent ? 'c1' : 'c0'}`
  expect(value.slice(0, -44)).toBe(message)
  expect(verify(`xp:request:${message}`, value.slice(-43), ['new-proxy-test-only-experiments-signing-key'])).toBe(true)
  expect(verify(`xp:request:${message}`, value.slice(-43), secrets)).toBe(false)
  expect(verify(message, value.slice(-43), ['new-proxy-test-only-experiments-signing-key'])).toBe(false)
})
test.each([2048, 2049])('request context budget counts the entire signed header (%i bytes)', async bytes => {
  // GET + three separators + c1 + the 43-byte MAC = 51 bytes.
  const path = '/' + 'x'.repeat(bytes - 52)
  const rt = runtime()
  const result = await resolveExperiments(request(path, { headers: { 'x-xp-request': 'attacker' } }), rt)
  const value = result.requestHeaders.get('x-xp-request')
  if (bytes === 2048) expect(Buffer.byteLength(value!)).toBe(2048)
  else expect(value).toBeNull()
  const rsc = await adaptedRequest(`${path}?_rsc=hash`, rscHeaders, true)
  expect((await resolveExperiments(rsc, rt)).requestHeaders.get('x-xp-request')).toBe(value)
})
test('consent fallback failure logs and serves control without rewrite or throwing', async () => {
  vi.spyOn(consentFallbackModule, 'consentFallback').mockImplementation(() => { throw new Error('corrupt manifest') })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const m = manifest([page({ status: 'decided', winnerArm: 'variantA' })])
  const result = await resolveExperiments(signedRequest('/original'), runtime(m, { cookie: { consent: () => false } }))
  expect(decode(result, m).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
  expect(result.rewrite).toBeUndefined()
  expect(log).toHaveBeenCalledExactlyOnceWith('[payload-experiments] identity-free fallback failed; serving non-exposable control')
})
test.each(['/courses/x', '/courses/x/'].flatMap(path => ['/courses/x', '/courses/x/'].map(target => ({ path, target }))))('normalised path attributes and page targets match $path against $target', async ({ path, target }) => {
  const m = manifest([page({ targeting: [rule('path', 'eq', '/courses/x')], arms: [
    { key: 'control', kind: 'control', weight: 0, pageTarget: target },
    { key: 'variantA', kind: 'variant', weight: 100, pageTarget: '/winner' },
  ] })])
  const result = await resolveExperiments(signedRequest(`${path}?query=keep`), runtime(m, { getUnit: () => ({ attributes: { path: '/spoof' } }) }))
  expect(decode(result, m, 'visitor').bySlug.hero).toMatchObject({ arm: 'variantA', exposable: true })
  expect(normalisePath(result.rewrite!.pathname)).toBe('/winner')
  expect(result.rewrite?.search).toBe('?query=keep')
})
test.each(['/', '/courses/%2F/'])('path ownership preserves root and encoding: %s', async path => {
  const normalised = path === '/' ? '/' : '/courses/%2F'
  const m = manifest([page({ targeting: [rule('path', 'eq', normalised)], arms: [
    { key: 'control', kind: 'control', weight: 0, pageTarget: normalised },
    { key: 'variantA', kind: 'variant', weight: 100, pageTarget: '/winner' },
  ] })])
  const result = await resolveExperiments(signedRequest(path), runtime(m))
  expect(decode(result, m, 'visitor').bySlug.hero!.exposable).toBe(true)
  expect(normalisePath(result.rewrite!.pathname)).toBe('/winner')
})


test('draft preview tokens disable caching before the server resolves the draft', async () => {
  const token = signPreviewToken({ e: 'draft', a: 'variantA', p: 0, exp: Math.floor(Date.now() / 1000) + 60 }, secrets)
  const result = await resolveExperiments(signedRequest(`/?xp_preview=${token}`), runtime())
  expect(result.responseHeaders?.get('cache-control')).toBe('no-store')
  expect(result.requestHeaders.get('x-xp-request')).toContain(`/?xp_preview=${token}`)
})


test('c0 corrupt arms cannot throw from either consent fallback or its control fallback', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const m = manifest([experiment({ status: 'decided', winnerArm: 'variantA', arms: null as unknown as ManifestExperiment['arms'] })])
  const result = await resolveExperiments(signedRequest(), runtime(m, { cookie: { consent: () => false } }))
  const empty = { ...manifest([]), revision: 0 }
  expect(decode(result, empty)).toMatchObject({ bySlug: {}, flagPoints: {}, deferred: [] })
  expect(result.rewrite).toBeUndefined()
  expect(result.setCookies).toEqual([])
  expect(log).toHaveBeenCalledExactlyOnceWith('[payload-experiments] identity-free fallback failed; serving non-exposable control')
})

test('consenting assign failure with corrupt arms returns empty assignments without rewriting', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const m = manifest([experiment({ arms: null as unknown as ManifestExperiment['arms'] })])
  const result = await resolveExperiments(signedRequest(), runtime(m))
  expect(decode(result, { ...manifest([]), revision: 0 }, 'visitor')).toMatchObject({ bySlug: {}, flagPoints: {}, deferred: [] })
  expect(result.rewrite).toBeUndefined()
  expect(log).toHaveBeenCalledExactlyOnceWith('[payload-experiments] assign failed; serving non-exposable control')
})

// CORE-L5b (owner smoke, 2026-11-07): a whole-page test whose Original is the homepage.
const homepage = (control: number) => manifest([page({ arms: [
  { key: 'control', kind: 'control', weight: control, pageTarget: '/' },
  { key: 'variantA', kind: 'variant', weight: 100 - control, pageTarget: '/home-2' },
] })])
test.each([
  { path: '/', control: 0, served: '/home-2', search: '' },
  { path: '/?x=1', control: 0, served: '/home-2', search: '?x=1' },
  { path: '/', control: 100, served: '/', search: '' },
  { path: '/home-2', control: 100, served: '/', search: '' },
  { path: '/home-2', control: 0, served: '/home-2', search: '' },
  { path: '/home-2/', control: 100, served: '/', search: '' },
  // A root target must not own every path: an unrelated page is never rewritten.
  { path: '/about', control: 0, served: undefined, search: undefined },
])('homepage Original: $path with control weight $control serves $served', async ({ path, control, served, search }) => {
  const m = homepage(control)
  const req = request(path, { headers: { cookie: `xp_id=${encodeUnitCookie('visitor', secrets)}`, 'x-host': 'keep' } })
  const result = await resolveExperiments(req, runtime(m))
  expect(decode(result, m, 'visitor').bySlug.hero).toMatchObject({ arm: control === 100 ? 'control' : 'variantA', exposable: true })
  expect(result.rewrite?.pathname).toBe(served)
  expect(result.rewrite?.search).toBe(search)
  const response = await createExperimentProxy(runtime(m))(req)
  const rewrite = response.headers.get('x-middleware-rewrite')
  if (served === undefined) expect([rewrite, response.headers.get('x-middleware-next')]).toEqual([null, '1'])
  else expect([new URL(rewrite!).pathname, new URL(rewrite!).search]).toEqual([served, search])
  expect(response.headers.get('x-middleware-request-x-host')).toBe('keep')
  expect(response.headers.get('x-middleware-request-x-xp-assignments')).toBeTruthy()
})

const audience = (key = 'audience', sourceClosedAt: string | null = null) =>
  experiment({ cohorts: [{ key, include: true, sourceClosedAt }],
    arms: [{ key: 'control', kind: 'control', weight: 0 }, { key: 'variantA', kind: 'variant', weight: 100 }] })

test('without cohort tests the proxy skips lookup and does not read or issue xp_c', async () => {
  const lookupCohorts = vi.fn()
  const req = signedRequest()
  const read = vi.spyOn(req.cookies, 'get')
  const result = await resolveExperiments(req, runtime(manifest(), { lookupCohorts }))
  expect(lookupCohorts).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalledWith('xp_c')
  expect(result.setCookies).toEqual([])
})

test.each([undefined, 'account'])('a newly minted visitor is looked up only with a user id (%s)', async userId => {
  const m = manifest([audience()])
  const lookupCohorts = vi.fn(async () => new Set(['audience']))
  const rt = runtime(m, { lookupCohorts, getUnit: () => ({ userId, attributes: {} }) })
  const result = await resolveExperiments(request(), rt)
  const visitorId = readSignedUnit(result.requestHeaders, rt)?.unitId
  expect(visitorId).toBeDefined()
  if (userId) expect(lookupCohorts).toHaveBeenCalledExactlyOnceWith({ keys: ['audience'], visitorId, userId })
  else expect(lookupCohorts).not.toHaveBeenCalled()
  expect(decode(result, m, visitorId, userId).bySlug.hero).toMatchObject({ arm: userId ? 'variantA' : 'control', exposable: Boolean(userId) })
})

test('batches two cohort tests and isolates a lookup rejection from other tests', async () => {
  const m = manifest([audience('z'), { ...audience('a'), slug: 'second' }, experiment({ slug: 'unrelated' })])
  const lookupCohorts = vi.fn<NonNullable<ExperimentsProxyRuntimeOptions['lookupCohorts']>>()
    .mockResolvedValueOnce(new Set(['a', 'z'])).mockRejectedValueOnce(new Error('Timeout'))
  const rt = runtime(m, { lookupCohorts })
  const first = decode(await resolveExperiments(signedRequest(), rt), m, 'visitor')
  expect(lookupCohorts).toHaveBeenCalledExactlyOnceWith({ keys: ['a', 'z'], visitorId: 'visitor', userId: undefined })
  expect(first.bySlug.hero).toMatchObject({ arm: 'variantA', exposable: true })
  expect(first.bySlug.second).toMatchObject({ arm: 'variantA', exposable: true })
  const second = decode(await resolveExperiments(signedRequest(), rt), m, 'visitor')
  expect(second.bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
  expect(second.bySlug.second).toMatchObject({ arm: 'control', exposable: false })
  expect(second.bySlug.unrelated).toEqual(first.bySlug.unrelated)
})

test('reuses a closed-source membership and ignores it when the current source is open', async () => {
  const now = new Date('2026-12-04T12:00:00Z')
  const m = manifest([audience('audience', now.toISOString())])
  const lookupCohorts = vi.fn().mockResolvedValueOnce(new Set(['audience'])).mockResolvedValueOnce(new Set())
  const rt = { ...runtime(m, { lookupCohorts, cookie: { domain: 'example.com' } }), now: () => now }
  const unitCookie = `xp_id=${encodeUnitCookie('visitor', secrets, +now)}`
  const first = await resolveExperiments(request('/', { headers: { cookie: unitCookie } }), rt)
  const cached = first.setCookies.find(cookie => cookie.name === 'xp_c')!
  expect(cached).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/', secure: true, domain: 'example.com', maxAge: 86_400 })
  expect(first.requestCookies).toContainEqual({ name: 'xp_c', value: cached.value })
  expect(first.requestHeaders.get('cookie')).toContain(`xp_c=${encodeURIComponent(cached.value)}`)
  const next = () => request('/', { headers: { cookie: `${unitCookie}; xp_c=${encodeURIComponent(cached.value)}` } })
  const reused = await resolveExperiments(next(), rt)
  expect(decode(reused, m, 'visitor').bySlug.hero?.arm).toBe('variantA')
  expect(reused.setCookies).toEqual([])
  expect(lookupCohorts).toHaveBeenCalledOnce()

  const open = manifest([audience()])
  const again = await resolveExperiments(next(), { ...runtime(open, { lookupCohorts }), now: () => now })
  expect(lookupCohorts).toHaveBeenCalledTimes(2)
  expect(decode(again, open, 'visitor').bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
  expect(again.setCookies).toEqual([])
})

test('refusing consent skips the cohort cookie and lookup, including for a decided winner', async () => {
  const m = manifest([{ ...audience(), status: 'decided', winnerArm: 'variantA' }])
  const lookupCohorts = vi.fn()
  const req = signedRequest()
  const read = vi.spyOn(req.cookies, 'get')
  const result = await resolveExperiments(req, runtime(m, { lookupCohorts, cookie: { consent: () => false } }))
  expect(lookupCohorts).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalledWith('xp_c')
  expect(result.setCookies).toEqual([])
  expect(decode(result, m).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
})

test('missing lookup gives non-exposable control and non-functions are refused in options', async () => {
  const m = manifest([audience()])
  expect(() => runtime(m, { lookupCohorts: true as never })).toThrow(/lookupCohorts/)
  const result = await resolveExperiments(signedRequest(), runtime(m))
  expect(decode(result, m, 'visitor').bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
})

test('a custom unit cookie named xp_c retains its identity and uses live membership', async () => {
  const now = new Date('2026-12-04T12:00:00Z')
  const m = manifest([audience('audience', now.toISOString())])
  const lookupCohorts = vi.fn(async () => new Set(['audience']))
  const rt = { ...runtime(m, { lookupCohorts, cookie: { name: 'xp_c' } }), now: () => now }
  const unit = encodeUnitCookie('visitor', secrets, +now - 200 * 86_400_000)
  const result = await resolveExperiments(request('/', { headers: { cookie: `xp_c=${unit}` } }), rt)
  expect(decode(result, m, 'visitor').bySlug.hero).toMatchObject({ arm: 'variantA', exposable: true })
  expect(lookupCohorts).toHaveBeenCalledOnce()
  expect(result.setCookies).toHaveLength(1)
  expect(readSignedUnit(result.requestHeaders, rt, +now)?.unitId).toBe('visitor')
})

test('an unresolved session defers a cohort exclusion instead of assuming the minted visitor is a non-member', async () => {
  const m = manifest([{ ...audience(), cohorts: [{ key: 'audience', include: false, sourceClosedAt: null }] }])
  const lookupCohorts = vi.fn()
  const rt = runtime(m, { lookupCohorts, getUnit: () => ({ attributes: {}, sessionUnknown: true }) })
  const result = await resolveExperiments(request(), rt)
  const visitorId = readSignedUnit(result.requestHeaders, rt)?.unitId
  expect(visitorId).toBeDefined()
  expect(decode(result, m, visitorId).deferred).toEqual(['hero'])
  expect(lookupCohorts).not.toHaveBeenCalled()
})

test('a cohort test that becomes inactive during lookup resolves to control', async () => {
  let now = new Date('2026-12-04T12:00:00Z')
  const m = manifest([{ ...audience(), active: { to: '2026-12-04T12:00:01Z', tz: 'UTC', windows: [] } }])
  const lookupCohorts = vi.fn(async () => {
    now = new Date('2026-12-04T12:00:01Z')
    return new Set(['audience'])
  })
  const rt = { ...runtime(m, { lookupCohorts }), now: () => now }
  const cookie = `xp_id=${encodeUnitCookie('visitor', secrets, +now)}`
  const result = await resolveExperiments(request('/', { headers: { cookie } }), rt)
  expect(decode(result, m, 'visitor').bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
})
