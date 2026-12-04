import { readFileSync, readdirSync } from 'node:fs'
import type { PayloadRequest } from 'payload'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DEFAULT_MAX_BODY_BYTES } from '../../src/constants.js'
import { resolveOptions } from '../../src/options.js'
import { insertEvents } from '../../src/db/events.js'
import { handleEvents } from '../../src/endpoints/events.js'
import { buildEndpoints } from '../../src/endpoints/index.js'
import { assign } from '../../src/runtime/assign.js'
import { encodeUnitCookie } from '../../src/runtime/cookie.js'
import { sign } from '../../src/runtime/signing.js'
import { defineExperimentsProxyRuntime } from '../../src/runtime/proxyRuntime.js'
import { NextRequest } from 'next/server.js'
import { resolveExperiments } from '../../src/proxy/resolve.js'
import { decodeAssignmentsHeader } from '../../src/runtime/header.js'
import { defineExperimentsServerRuntime } from '../../src/server/serverRuntime.js'
import type { ResolvedOptions } from '../../src/types/contracts.js'
import type { Manifest, ManifestExperiment } from '../../src/types/manifest.js'

vi.mock('../../src/db/events.js', () => ({ insertEvents: vi.fn(async () => 1) }))
const insert = vi.mocked(insertEvents)
const ts = '2026-10-31T03:30:00.000Z'
const secrets = ['current-experiments-test-signing-key', 'previous-experiments-test-signing-key']
const signed = encodeUnitCookie('visitor', secrets, Date.parse(ts) - 3250)
const conversion = { type: 'conversion', eventName: 'registration', idempotencyKey: 'key' }
const exposure = { type: 'exposure', experiment: 'example-experiment', phase: 1, arm: 'variantA', policy: 'manual' }
function experiment(patch: Partial<ManifestExperiment> = {}): ManifestExperiment {
  return { id: 42, slug: 'example-experiment', kind: 'code', unitType: 'visitor', status: 'running', phase: 1, phaseKind: 'test',
    seed: 'events-seed|', coverage: 1, arms: [{ key: 'control', kind: 'control', weight: 0 }, { key: 'variantA', kind: 'variant', weight: 100 }],
    targeting: [], exposurePolicy: 'manual', deferrable: false, ...patch }
}
function fixture(patch: Partial<ManifestExperiment> = {}) {
  const manifest: Manifest = { v: 1, revision: 1, experiments: [experiment(patch)], flagDefaults: {}, archivedWinners: {}, archivedPages: {} }
  const load = vi.fn(async (): Promise<Manifest | null> => manifest)
  const proxy = defineExperimentsProxyRuntime({ secret: secrets, apiRoute: '/api', rateLimitUnit: false, loadManifest: load })
  const runtime = defineExperimentsServerRuntime(proxy, { getPayload: vi.fn(), attributesOf: user => ({ loggedIn: Boolean(user) }) })
  const options: ResolvedOptions = { runtime, events: { rateLimit: false }, access: { manage: () => false }, eventSources: [{ name: 'registration', clientWritable: true }],
    attributeKeys: { campaign: { type: 'string' }, amount: { type: 'number' }, member: { type: 'boolean' } } }
  const error = vi.fn(), warn = vi.fn()
  const execute = vi.fn(async () => ({ rows: [{ revision: manifest.revision, manifest }] }))
  const payload = { config: { serverURL: 'https://example.test' }, logger: { error, warn }, db: { drizzle: { execute } } }
  function request(body: unknown = { events: [exposure, conversion] }, headers: Record<string, string> = {},
    extra: { raw?: boolean; cookie?: string | null; user?: { id: string | number }; url?: string; omitFetchMetadata?: boolean } = {}): PayloadRequest {
    const req = new Request(extra.url ?? 'https://example.test/api/xp/events', {
      method: 'POST', headers: { ...(extra.omitFetchMetadata ? {} : { 'sec-fetch-site': 'same-origin' }), ...(extra.cookie === null ? {} : { cookie: `xp_id=${extra.cookie ?? signed}` }), ...headers },
      body: extra.raw ? body as BodyInit : JSON.stringify(body), duplex: 'half',
    } as RequestInit)
    return Object.assign(req, { payload, user: extra.user }) as unknown as PayloadRequest
  }
  const run = (req: PayloadRequest) => handleEvents(req, { options })
  return { options, manifest, load, request, run, error, warn, execute, payload }
}
async function accepted(response: Response) {
  expect(response.status).toBe(202)
  expect(await response.text()).toBe('{}')
}
const stored = () => insert.mock.calls.flatMap(call => call[1])
beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers().setSystemTime(new Date(ts)) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const fixtureDirectory = new URL('../_fixtures/events/', import.meta.url)
for (const name of readdirSync(fixtureDirectory).filter(name => name.endsWith('.json'))) {
  test.each(['text/plain', 'application/json'])(`accepts shared ${name} as %s`, async contentType => {
    const body = JSON.parse(readFileSync(new URL(name, fixtureDirectory), 'utf8'))
    const policy = body.events.find((event: { type: string }) => event.type === 'exposure')?.policy ?? 'manual'
    const f = fixture({ exposurePolicy: policy })
    await accepted(await f.run(f.request(body, { 'content-type': contentType })))
    expect(stored()).toHaveLength(body.events.length)
    expect(insert).toHaveBeenCalledOnce()
  })
}

test('empty batch is accepted without a write', async () => {
  const f = fixture()
  await accepted(await f.run(f.request({ events: [] })))
  expect(insert).not.toHaveBeenCalled()
})
test.each(['{', 'null', '[]', '{}', '{"events":null}', '{"events":{}}', JSON.stringify({ events: Array(21).fill(conversion) })])('malformed body is 422 (%s)', async body => {
  const f = fixture()
  const response = await f.run(f.request(body, {}, { raw: true }))
  expect(response.status).toBe(422)
  expect(await response.json()).toMatchObject({ errors: [{ code: 'invalid-body' }] })
  expect(insert).not.toHaveBeenCalled()
})
test('absent and failed body streams are 422', async () => {
  const f = fixture()
  for (const body of [null, new ReadableStream({ start(controller) { controller.error(new Error('stream failed')) } })]) {
    expect((await f.run(f.request(body, {}, { raw: true }))).status).toBe(422)
  }
})
test.each([undefined, '1'])('stops a chunked over-cap body with Content-Length %s', async length => {
  const f = fixture()
  const cancel = vi.fn()
  let reads = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { reads++; controller.enqueue(new Uint8Array(4096)) }, cancel,
  }, { highWaterMark: 0 })
  const response = await f.run(f.request(stream, length ? { 'content-length': length } : {}, { raw: true }))
  expect(response.status).toBe(413)
  expect(await response.json()).toMatchObject({ errors: [{ code: 'body-too-large' }] })
  expect(reads).toBe(3)
  expect(cancel).toHaveBeenCalledOnce()
  expect(insert).not.toHaveBeenCalled()
})
test('exactly the default cap is accepted, regardless of declared length', async () => {
  const f = fixture()
  const json = JSON.stringify({ events: [conversion] })
  const body = json + ' '.repeat(DEFAULT_MAX_BODY_BYTES - Buffer.byteLength(json))
  await accepted(await f.run(f.request(body, { 'content-length': '9999999' }, { raw: true })))
  expect(stored()).toHaveLength(1)
})
test('custom cap counts UTF-8 bytes, including across chunk boundaries', async () => {
  const f = fixture()
  const bytes = new TextEncoder().encode(JSON.stringify({ events: [{ ...conversion, idempotencyKey: 'é' }] }))
  f.options.events = { rateLimit: false, maxBodyBytes: bytes.byteLength }
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
    controller.close()
  } })
  await accepted(await f.run(f.request(stream, {}, { raw: true })))
  f.options.events.maxBodyBytes = bytes.byteLength - 1
  expect((await f.run(f.request(bytes, {}, { raw: true }))).status).toBe(413)
})
test.each([null, 'visitor', `${signed.slice(0, -1)}!`, encodeUnitCookie('visitor', ['wrong'])])('requires a signed cookie (%s)', async cookie => {
  const f = fixture()
  const req = f.request(undefined, {}, { cookie })
  expect((await handleEvents(req, { options: f.options })).status).toBe(401)
  const endpoint = buildEndpoints({ options: f.options }).find(route => route.path === '/xp/events')!
  expect((await endpoint.handler(f.request(undefined, {}, { cookie }))).status).toBe(401)
  expect(insert).not.toHaveBeenCalled()
})
test('accepts rotated secrets and the configured cookie name through the registered endpoint', async () => {
  const f = fixture()
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, cookie: { name: 'custom-id', maxAgeDays: 1 } }
  const req = f.request(undefined, { cookie: `custom-id=${encodeUnitCookie('visitor', ['previous-experiments-test-signing-key'])}` })
  const endpoint = buildEndpoints({ options: f.options }).find(route => route.path === '/xp/events')!
  await accepted(await endpoint.handler(req))
  expect(stored()).toHaveLength(2)
})
test('records server-derived timing for browser rows and marks legacy visitors as returning', async () => {
  const f = fixture()
  f.options.events.rateLimit = () => { vi.setSystemTime(Date.parse(ts) + 1000); return true }
  const reportedAge = { _xp: { unitAgeMs: 1 }, unitAgeMs: 1 }
  await accepted(await f.run(f.request({ events: [{ ...exposure, attributes: reportedAge }, { ...conversion, attributes: reportedAge }] })))
  expect(stored().map(row => row.attributes)).toEqual([{ _xp: { unitAgeMs: 3250 } }, { _xp: { unitAgeMs: 3250 } }])
  expect(stored().map(row => row.ts)).toEqual([new Date(Date.parse(ts) + 1000).toISOString(), new Date(Date.parse(ts) + 1000).toISOString()])
  insert.mockClear()
  const legacy = `visitor.${sign('xp:unit:visitor', secrets)}`
  await accepted(await f.run(f.request(undefined, {}, { cookie: legacy })))
  expect(stored().map(row => row.attributes)).toEqual([{ _xp: { unitAgeMs: 'legacy' } }, { _xp: { unitAgeMs: 'legacy' } }])
  insert.mockClear()
  const upgraded = encodeUnitCookie('visitor', secrets, 'legacy')
  await accepted(await f.run(f.request(undefined, {}, { cookie: upgraded })))
  expect(stored().map(row => row.attributes)).toEqual([{ _xp: { unitAgeMs: 'legacy' } }, { _xp: { unitAgeMs: 'legacy' } }])
})
test.each([undefined, '2027-01-01'])('events from both legacy cookie formats are accepted up to the UTC boundary (%s)', async legacyCutoff => {
  const f = fixture()
  const proxy = f.options.runtime.proxyRuntime
  f.options.runtime.proxyRuntime = { ...proxy, cookie: { ...proxy.cookie, legacyCutoff } }
  const cutoff = Date.parse(legacyCutoff ?? '2028-01-07')
  vi.setSystemTime(cutoff - 1)
  const cookies = [`visitor.${sign('xp:unit:visitor', secrets)}`, encodeUnitCookie('visitor', secrets, 'legacy')]
  const endpoint = buildEndpoints({ options: f.options }).find(route => route.path === '/xp/events')!
  for (const cookie of cookies) await accepted(await endpoint.handler(f.request(undefined, {}, { cookie })))
  expect(stored()).toHaveLength(4)
  expect(stored().every(row => row.attributes?._xp && (row.attributes._xp as { unitAgeMs: unknown }).unitAgeMs === 'legacy')).toBe(true)
  vi.setSystemTime(cutoff)
  for (const cookie of cookies) expect((await endpoint.handler(f.request(undefined, {}, { cookie }))).status).toBe(401)
  expect(insert).toHaveBeenCalledTimes(cookies.length)
})
test('an issue time ahead of the receiving instance is unknown for timing', async () => {
  const f = fixture()
  const cookie = encodeUnitCookie('visitor', secrets, Date.parse(ts) + 100)
  await accepted(await f.run(f.request(undefined, {}, { cookie })))
  expect(stored().map(row => row.attributes)).toEqual([{ _xp: { unitAgeMs: null } }, { _xp: { unitAgeMs: null } }])
})
test.each(['false', 'throws'])('consent %s suppresses all storage with a stale cookie', async mode => {
  const f = fixture()
  f.options.events = { rateLimit: false, dimensions: ['loggedIn', 'path'] }
  const consent = vi.fn(request => {
    expect(request.cookies.get('xp_id')?.value).toBe(signed)
    expect(request.nextUrl.pathname).toBe('/api/xp/events')
    if (mode === 'throws') throw new Error('consent unavailable')
    return false
  })
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, cookie: { ...f.options.runtime.proxyRuntime.cookie, consent } }
  await accepted(await f.run(f.request()))
  expect(consent).toHaveBeenCalledOnce()
  expect(f.load).not.toHaveBeenCalled()
  expect(insert).not.toHaveBeenCalled()
})
test.each(['false', 'throws'])('rate limiter %s returns no-oracle response with no writes', async mode => {
  const f = fixture()
  const rateLimit = vi.fn(async () => { if (mode === 'throws') throw new Error('limiter down'); return false })
  f.options.events = { rateLimit }
  const req = f.request()
  await accepted(await f.run(req))
  expect(rateLimit).toHaveBeenCalledWith({ req, unitId: 'visitor', unitType: 'visitor' })
  expect(insert).not.toHaveBeenCalled()
})
test('true rate limiter permits storage', async () => {
  const f = fixture()
  f.options.events = { rateLimit: async () => true }
  await accepted(await f.run(f.request()))
  expect(stored()).toHaveLength(2)
})
test.each([
  { 'sec-fetch-site': 'same-site', origin: 'https://example.test', referer: 'https://example.test/page' },
  { 'sec-fetch-site': 'cross-site' },
  { 'sec-fetch-site': 'none', origin: 'https://example.test' },
  { 'sec-fetch-site': 'unexpected' },
  { origin: 'https://sibling.example.test', referer: 'https://example.test/page' },
  { referer: 'https://sibling.example.test/' },
  { origin: 'null' },
] as Array<Record<string, string>>)('drops requests with disallowed browser origin context (%j)', async headers => {
  const f = fixture()
  const rateLimit = vi.fn(() => true)
  f.options.events = { rateLimit }
  await accepted(await f.run(f.request(undefined, headers, { omitFetchMetadata: true })))
  expect(rateLimit).not.toHaveBeenCalled()
  expect(insert).not.toHaveBeenCalled()
  expect(f.warn).toHaveBeenCalledWith({ droppedRequests: 1 }, expect.stringContaining('origin check'))
})
test.each([
  { 'sec-fetch-site': 'same-origin', origin: 'null' },
  { 'sec-fetch-site': 'same-origin', origin: 'https://other.example.test', referer: 'https://example.test/page' },
  { 'sec-fetch-site': 'same-origin' },
  { origin: 'https://example.test' },
  { referer: 'https://example.test/page' },
  {},
] as Array<Record<string, string>>)('accepts browser beacons behind a reverse proxy (%j)', async headers => {
  const f = fixture()
  await accepted(await f.run(f.request(undefined, { 'content-type': 'text/plain;charset=UTF-8', ...headers },
    { omitFetchMetadata: true, url: 'http://internal:3000/api/xp/events' })))
  expect(stored()).toHaveLength(2)
  expect(f.warn).not.toHaveBeenCalled()
})
test('honors the configured public origin over Payload serverURL and preserves the beacon page path', async () => {
  const f = fixture({ targeting: [{ attribute: 'path', op: 'eq', value: '/page', type: 'string' }] })
  f.options.events.origin = 'https://public.example.test'
  const url = 'http://localhost:3000/api/xp/events'
  await accepted(await f.run(f.request(undefined, { origin: 'https://example.test' }, { omitFetchMetadata: true, url })))
  expect(insert).not.toHaveBeenCalled()
  await accepted(await f.run(f.request(undefined, { origin: 'https://public.example.test', referer: 'https://public.example.test/page' },
    { omitFetchMetadata: true, url })))
  expect(stored().map(row => row.type)).toEqual(['exposure', 'conversion'])
})
test.each(['https://release.preview.test', 'https://www.example.test', 'https://example-alt.test'].flatMap(origin =>
  (['viewport', 'pageview', 'manual'] as const).map(policy => ({ origin, policy }))))(
  'retains the path for $policy beacons from $origin', async ({ origin, policy }) => {
    const f = fixture({ exposurePolicy: policy, targeting: [{ attribute: 'path', op: 'eq', value: '/page', type: 'string' }] })
    f.options.events.origin = 'https://example.test'
    const requestURL = `${origin}/api/xp/events`
    const forward = { 'x-forwarded-host': new URL(origin).host, 'x-forwarded-proto': 'https' }
    for (const url of [requestURL, 'http://listener:3000/api/xp/events']) {
      insert.mockClear()
      await accepted(await f.run(f.request({ events: [{ ...exposure, policy }] }, {
        referer: `${origin}/page`, ...(url === requestURL ? {} : forward),
      }, { url })))
      expect(stored()).toMatchObject([{ type: 'exposure', arm: 'variantA' }])
    }
  },
)
test('same-origin metadata cannot supply a path from the configured origin on an alternate host', async () => {
  const f = fixture({ targeting: [{ attribute: 'path', op: 'eq', value: '/page', type: 'string' }] })
  f.options.events.origin = 'https://example.test'
  await accepted(await f.run(f.request({ events: [exposure] }, { referer: 'https://example.test/page' },
    { url: 'https://alternate.test/api/xp/events' })))
  expect(insert).not.toHaveBeenCalled()
})
test('origin fallback cannot use an internal server URL or forwarded headers without a public origin', async () => {
  const f = fixture()
  f.payload.config.serverURL = ''
  await accepted(await f.run(f.request(undefined, { origin: 'https://example.test', 'x-forwarded-host': 'example.test', 'x-forwarded-proto': 'https' },
    { omitFetchMetadata: true })))
  expect(insert).not.toHaveBeenCalled()
  await accepted(await f.run(f.request(undefined, {}, { omitFetchMetadata: true })))
  expect(stored()).toHaveLength(2)
})
test('origin drop counts are batched into one server warning per minute', async () => {
  const f = fixture()
  const send = () => f.run(f.request(undefined, { 'sec-fetch-site': 'same-site' }))
  for (let index = 0; index < 4; index++) await accepted(await send())
  expect(f.warn).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(60_000)
  await accepted(await send())
  expect(f.warn.mock.calls.map(([data]) => data)).toEqual([{ droppedRequests: 1 }, { droppedRequests: 4 }])
  expect(insert).not.toHaveBeenCalled()
})
test('expired timed cookies cannot write browser events', async () => {
  const f = fixture()
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, cookie: { name: 'xp_id', maxAgeDays: 1 } }
  const value = encodeUnitCookie('expired', secrets, Date.parse(ts) - 86_400_000)
  const endpoint = buildEndpoints({ options: f.options }).find(route => route.path === '/xp/events')!
  expect((await endpoint.handler(f.request(undefined, {}, { cookie: value }))).status).toBe(401)
  expect(insert).not.toHaveBeenCalled()
})
test.each(['https://example.test/path', 'https://example.test/path/..', 'https://example.test/?q=1', 'https://user@example.test', 'ftp://example.test'])(
  'events.origin rejects a value other than a public HTTP(S) origin (%s)', origin => {
    const { options } = fixture()
    expect(() => resolveOptions({ ...options, events: { ...options.events, origin } })).toThrow('events.origin')
  },
)
test.each(['bot', 'staff', 'proxy-staff', 'preview-query', 'preview-referrer', 'draft-cookie'])('%s suppresses exposures and mismatch diagnostics', async mode => {
  const f = fixture()
  if (mode === 'staff') f.options.runtime.attributesOf = () => ({ staff: true })
  if (mode === 'proxy-staff') f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, getUnit: async () => ({ attributes: { staff: true } }) }
  const headers: Record<string, string> = mode === 'bot' ? { 'user-agent': 'Googlebot' }
    : mode === 'preview-referrer' ? { referer: 'https://example.test/page?xp_preview=token' }
    : mode === 'draft-cookie' ? { cookie: `xp_id=${signed}; __prerender_bypass=draft` } : {}
  await accepted(await f.run(f.request({ events: [exposure, { ...exposure, arm: 'control' }, conversion] }, headers,
    { url: `https://example.test/api/xp/events${mode === 'preview-query' ? '?xp_preview=token' : ''}` })))
  expect(stored().map(row => row.type)).toEqual(['conversion'])
})
test.each(['phase', 'policy', 'render', 'stopped', 'allocation', 'layer', 'targeting', 'unknown', 'missing-user', 'decided-no-rollout'])('drops non-exposable or invalid %s exposure', async mode => {
  const f = fixture()
  let event = { ...exposure }
  const exp = f.manifest.experiments[0]!
  if (mode === 'phase') event.phase++
  if (mode === 'policy') event.policy = 'viewport'
  if (mode === 'render') { exp.exposurePolicy = 'render'; event.policy = 'render' }
  if (mode === 'stopped') (exp as unknown as { status: string }).status = 'stopped'
  if (mode === 'allocation') exp.coverage = 0
  if (mode === 'layer') exp.layer = { slug: 'layer', slices: [] }
  if (mode === 'targeting') exp.targeting = [{ attribute: 'loggedIn', type: 'boolean', op: 'eq', value: true }]
  if (mode === 'unknown') event.experiment = 'unknown'
  if (mode === 'missing-user') exp.unitType = 'user'
  if (mode === 'decided-no-rollout') { exp.status = 'decided'; exp.winnerArm = 'variantA' }
  await accepted(await f.run(f.request({ events: [event, { ...event, arm: 'control' }] })))
  expect(insert).not.toHaveBeenCalled()
})
test('a decided rollout still exposes its assigned arm', async () => {
  const f = fixture({ status: 'decided', phaseKind: 'rollout', winnerArm: 'variantA', holdoutKey: 'holdout', arms: [
    { key: 'control', kind: 'control', weight: 0 }, { key: 'variantA', kind: 'variant', weight: 99 }, { key: 'holdout', kind: 'holdout', weight: 1 },
  ] })
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toMatchObject([{ type: 'exposure', arm: 'variantA' }])
})
test('mismatches use diagnostic rows and one daily key per experiment, phase and unit', async () => {
  const f = fixture()
  const bad = { ...exposure, arm: 'control' }
  await accepted(await f.run(f.request({ events: [bad, { ...bad, arm: 'variantB' }] })))
  expect(stored()).toMatchObject([{ type: 'arm-mismatch', experimentId: 42, phase: 1, unitType: 'visitor', unitId: 'visitor',
    ts, dedupeKey: 'mismatch:42:1:visitor:2026-10-31' }])
  expect(insert).toHaveBeenCalledOnce()
  await accepted(await f.run(f.request({ events: [bad] })))
  expect(stored().map(row => row.dedupeKey)).toEqual(Array(2).fill('mismatch:42:1:visitor:2026-10-31'))
  vi.setSystemTime(new Date('2026-11-01T00:00:00Z'))
  await accepted(await f.run(f.request({ events: [bad] })))
  expect(stored().at(-1)?.dedupeKey).toBe('mismatch:42:1:visitor:2026-11-01')
})
test('authenticated user units use req.user via userIdOf, ignoring proxy user identity', async () => {
  const f = fixture({ unitType: 'user', arms: [
    { key: 'control', kind: 'control', weight: 50 }, { key: 'variantA', kind: 'variant', weight: 50 },
  ] })
  const runtime = f.options.runtime
  runtime.userIdOf = vi.fn(user => `host-${user.id}`)
  runtime.getUser = vi.fn(async () => { throw new Error('req.user is authoritative') })
  const attributesOf = vi.fn(user => ({ loggedIn: Boolean(user), member: true }))
  runtime.attributesOf = attributesOf
  runtime.proxyRuntime = { ...runtime.proxyRuntime, getUnit: async () => ({ userId: 'proxy-user', attributes: { member: false } }) }
  const assignments = assign(f.manifest, { visitorId: 'visitor', userId: 'host-123' }, { loggedIn: true }, { now: 0 })
  const arm = assignments.bySlug['example-experiment']!.arm
  await accepted(await f.run(f.request({ events: [{ ...exposure, arm }, conversion] }, {}, { user: { id: 123 } })))
  expect(runtime.userIdOf).toHaveBeenCalledWith({ id: 123 })
  expect(runtime.getUser).not.toHaveBeenCalled()
  expect(attributesOf).toHaveBeenCalledWith({ id: 123 })
  expect(stored()).toMatchObject([
    { type: 'exposure', unitId: 'host-123', unitType: 'user', userId: 'host-123', dedupeKey: `exposure:42:1:${arm}:host-123:2026-10-31` },
    { type: 'conversion', unitId: 'visitor', userId: 'host-123' },
  ])
})
test.each(['Payload', 'server runtime', 'proxy runtime'] as const)('accepts signed-in exposures and conversions without a visitor cookie via %s', async auth => {
  const f = fixture({ unitType: 'user', targeting: [{ attribute: 'loggedIn', op: 'eq', value: true, type: 'boolean' }] })
  f.manifest.experiments.push(experiment({ id: 43, slug: 'visitor-test' }))
  const runtime = f.options.runtime
  const account = { id: 'account' }
  if (auth === 'server runtime') runtime.getUser = vi.fn(async () => account)
  if (auth === 'proxy runtime') runtime.proxyRuntime = { ...runtime.proxyRuntime, getUnit: async request =>
    ({ userId: request.nextUrl.pathname === '/api/xp/events' ? account.id : 'different-page-context', attributes: {} }) }
  const rateLimit = vi.fn(() => true)
  f.options.events.rateLimit = rateLimit
  const request = f.request({ events: [exposure, { ...exposure, experiment: 'visitor-test' }, { ...conversion, userId: 'submitted', unitId: 'submitted' }] },
    { referer: 'https://example.test/page', 'x-xp-user': 'submitted' }, { cookie: null, user: auth === 'Payload' ? account : undefined })
  const endpoint = buildEndpoints({ options: f.options }).find(route => route.path === '/xp/events')!
  await accepted(await endpoint.handler(request))
  expect(rateLimit).toHaveBeenCalledExactlyOnceWith({ req: request, unitId: account.id, unitType: 'user' })
  expect(stored()).toMatchObject([
    { type: 'exposure', experimentId: 42, unitId: account.id, unitType: 'user', userId: account.id },
    { type: 'conversion', unitId: account.id, unitType: 'user', userId: account.id, attributes: { _xp: { unitAgeMs: null } } },
  ])
})
test.each(['origin', 'consent', 'rate limit', 'rate limit outage', 'server-only source'])('applies %s checks to signed-in beacons without a cookie', async check => {
  const f = fixture({ unitType: 'user' })
  const proxy = f.options.runtime.proxyRuntime
  if (check === 'consent') f.options.runtime.proxyRuntime = { ...proxy, cookie: { ...proxy.cookie, consent: () => false } }
  if (check === 'rate limit') f.options.events.rateLimit = async () => false
  if (check === 'rate limit outage') f.options.events.rateLimit = async () => { throw new Error('limiter unavailable') }
  if (check === 'server-only source') f.options.eventSources = [{ name: 'registration', clientWritable: false }]
  await accepted(await f.run(f.request({ events: [conversion] }, check === 'origin' ? { 'sec-fetch-site': 'cross-site' } : {},
    { cookie: null, user: { id: 'account' } })))
  expect(insert).not.toHaveBeenCalled()
})
test('a session lookup failure still counts cookie-authenticated visitor events without session rules', async () => {
  const f = fixture()
  f.options.runtime.getUser = async () => { throw new Error('session unavailable') }
  f.manifest.experiments.push(experiment({ id: 43, slug: 'session-test',
    targeting: [{ attribute: 'loggedIn', op: 'eq', value: false, type: 'boolean' }] }))
  await accepted(await f.run(f.request({ events: [exposure, { ...exposure, experiment: 'session-test' }, conversion] })))
  expect(stored()).toMatchObject([{ type: 'exposure', experimentId: 42 }, { type: 'conversion', unitId: 'visitor' }])
  expect(f.error).toHaveBeenCalledWith(expect.anything(), 'Experiments: events session lookup failed')
})
test('a proxy session lookup failure preserves visitor events with verified page context', async () => {
  const f = fixture({ targeting: [{ attribute: 'path', op: 'eq', value: '/page', type: 'string' }] })
  const runtime = f.options.runtime
  runtime.proxyRuntime = { ...runtime.proxyRuntime, getUnit: async request => {
    if (request.nextUrl.pathname !== '/page') throw new Error('only page context is supported')
    return { attributes: {} }
  } }
  await accepted(await f.run(f.request(undefined, { referer: 'https://example.test/page' })))
  expect(stored()).toMatchObject([{ type: 'exposure', experimentId: 42 }, { type: 'conversion', unitId: 'visitor' }])
})
test('server attributes override proxy attributes for targeting', async () => {
  const f = fixture({ targeting: [{ attribute: 'member', type: 'boolean', op: 'eq', value: true }] })
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, getUnit: async () => ({ attributes: { member: false } }) }
  f.options.runtime.attributesOf = () => ({ member: true })
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toHaveLength(1)
})
test('recomputes page-path targeting from a same-origin referrer with the shared normalization', async () => {
  const f = fixture({ targeting: [{ attribute: 'path', type: 'string', op: 'eq', value: '/article' }] })
  const getUnit = vi.fn(async request => {
    if (request.nextUrl.pathname !== '/api/xp/events') expect(request.nextUrl.pathname).toBe('/article//')
    return { attributes: { path: '/wrong' } }
  })
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, getUnit }
  f.options.runtime.attributesOf = () => ({ path: '/wrong-again' })
  await accepted(await f.run(f.request({ events: [exposure] }, { referer: 'https://example.test/article//?campaign=autumn' })))
  expect(stored()).toHaveLength(1)
  expect(stored()[0]?.type).toBe('exposure')
})
test.each(['/', '/a', '/a/', '/a//'])('proxy and endpoint agree on path eligibility for %s', async pathname => {
  const f = fixture()
  // Try both possible target paths to check eligibility and rejection for each URL.
  for (const target of ['/', '/a']) {
    f.manifest.experiments[0]!.targeting = [{ attribute: 'path', type: 'string', op: 'eq', value: target }]
    const proxy = { ...f.options.runtime.proxyRuntime, getUnit: async () => ({ attributes: { path: '/spoof' } }) }
    f.options.runtime.proxyRuntime = proxy
    f.options.runtime.attributesOf = () => ({ path: '/also-spoof' })
    const url = `https://example.test${pathname}`
    const proxied = await resolveExperiments(new NextRequest(url, { headers: { cookie: `xp_id=${signed}` } }), proxy)
    const assignments = decodeAssignmentsHeader(proxied.requestHeaders.get('x-xp-assignments')!, { secrets, visitorId: 'visitor', manifest: f.manifest })!
    const assigned = assignments.bySlug['example-experiment']!
    const expected = target === (pathname === '/' ? '/' : '/a')
    expect(assigned.exposable).toBe(expected)
    insert.mockClear()
    await accepted(await f.run(f.request({ events: [{ ...exposure, arm: assigned.arm }] }, { referer: url })))
    expect(stored().length > 0).toBe(assigned.exposable)
  }
})
test.each([false, true])('unknown session with declared staff suppresses exposure and mismatch rows (authenticated=%s)', async authenticated => {
  const f = fixture()
  f.options.attributeKeys = { staff: { type: 'boolean' } }
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, getUnit: async () => ({ attributes: { staff: false }, sessionUnknown: true }) }
  await accepted(await f.run(f.request({ events: [exposure, { ...exposure, arm: 'control' }, conversion] }, {},
    { user: authenticated ? { id: 'user' } : undefined })))
  expect(stored().map(row => row.type)).toEqual(authenticated ? ['exposure', 'arm-mismatch', 'conversion'] : ['conversion'])
})
test('the events handler selects the last signed unit cookie through the registered route', async () => {
  const f = fixture()
  const cookie = `xp_id=${signed}; xp_id=${encodeUnitCookie('last', ['previous-experiments-test-signing-key'])}`
  await accepted(await f.run(f.request(undefined, { cookie })))
  const endpoint = buildEndpoints({ options: f.options }).find(route => route.path === '/xp/events')!
  await accepted(await endpoint.handler(f.request(undefined, { cookie })))
  expect(stored()).toHaveLength(4)
  expect(stored().every(row => row.unitId === 'last')).toBe(true)
  const invalidLast = `xp_id=${signed}; xp_id=unsigned`
  expect((await f.run(f.request(undefined, { cookie: invalidLast }))).status).toBe(401)
  expect((await endpoint.handler(f.request(undefined, { cookie: invalidLast }))).status).toBe(401)
})
test.each([undefined, 'https://other.test/article', 'bad-url'])('missing or invalid page context never uses the API route or host-supplied path (%s)', async referer => {
  const f = fixture({ targeting: [{ attribute: 'path', type: 'string', op: 'eq', value: '/article' }] })
  f.options.runtime.attributesOf = () => ({ path: '/article' })
  await accepted(await f.run(f.request({ events: [exposure] }, referer ? { referer } : {})))
  expect(insert).not.toHaveBeenCalled()
})
test('never trusts inbound assignment or identity fields', async () => {
  const f = fixture()
  await accepted(await f.run(f.request({ events: [{ ...exposure, arm: 'control', unitId: 'forged' }, { ...conversion, userId: 'forged', value: 999 }] },
    { 'x-xp-assignments': 'unsigned-preview', 'x-xp-user': 'forged' })))
  expect(stored()).toMatchObject([{ type: 'arm-mismatch', unitId: 'visitor' }, { type: 'conversion', unitId: 'visitor', value: 1 }])
  expect(stored().every(row => row.userId === undefined)).toBe(true)
})
test.each(['private', 'revenue', 'unlisted'])('rejects %s conversion source', async mode => {
  const f = fixture()
  f.options.eventSources = []
  f.options.metricSources = mode === 'unlisted' ? [] : [{ id: 'registration', label: 'Registration', kind: mode === 'revenue' ? 'revenue' : 'count',
    keyedBy: 'visitor', clientWritable: mode === 'revenue', query: async () => [] }]
  await accepted(await f.run(f.request({ events: [conversion] })))
  expect(insert).not.toHaveBeenCalled()
})
test('server-only event conversions have the same silent response as unlisted names', async () => {
  const f = fixture()
  f.options.eventSources = [{ name: 'registration', clientWritable: false }]
  await accepted(await f.run(f.request({ events: [conversion] })))
  await accepted(await f.run(f.request({ events: [{ ...conversion, eventName: 'unlisted' }] })))
  expect(insert).not.toHaveBeenCalled()
})
test.each(['registration', { name: 'registration', clientWritable: true }])('permits writable event source %j', async entry => {
  const f = fixture()
  f.options.eventSources = resolveOptions({ ...f.options, eventSources: [entry] }).eventSources
  await accepted(await f.run(f.request({ events: [conversion] })))
  expect(stored()).toMatchObject([{ type: 'conversion', eventName: 'registration', value: 1 }])
  expect(insert).toHaveBeenCalledOnce()
})
test.each(['binomial', 'count'] as const)('permits clientWritable %s sources and stores 1', async kind => {
  const f = fixture()
  f.options.eventSources = []
  f.options.metricSources = [{ id: 'registration', label: 'Registration', kind, keyedBy: 'user', clientWritable: true, query: async () => [] }]
  await accepted(await f.run(f.request({ events: [{ ...conversion, value: 500 }] })))
  expect(stored()).toMatchObject([{ value: 1 }])
})
test.each(['', '   ', null, 5])('drops an empty or invalid idempotency key (%s)', async idempotencyKey => {
  const f = fixture()
  await accepted(await f.run(f.request({ events: [{ ...conversion, idempotencyKey }] })))
  expect(insert).not.toHaveBeenCalled()
})
test.each(['1e400', '-1e400', 'null', '"Infinity"'])('refuses non-finite or non-numeric wire values (%s)', async value => {
  const f = fixture()
  await accepted(await f.run(f.request(`{"events":[{"type":"conversion","eventName":"registration","idempotencyKey":"key","value":${value}}]}`, {}, { raw: true })))
  expect(insert).not.toHaveBeenCalled()
})
test('allow-lists attribute keys and declared primitive types', async () => {
  const f = fixture()
  const attributes = JSON.parse('{"campaign":"autumn","amount":2,"member":true,"email":"private","__proto__":"private","constructor":"private"}')
  await accepted(await f.run(f.request({ events: [{ ...conversion, attributes }, { ...conversion, idempotencyKey: 'second',
    attributes: { campaign: {}, amount: '2', member: [], other: false } }] })))
  expect(stored().map(row => row.attributes)).toEqual([
    { campaign: 'autumn', amount: 2, member: true, _xp: { unitAgeMs: 3250 } }, { _xp: { unitAgeMs: 3250 } },
  ])
})
test('uses exposure and client-conversion namespaces and one batch on the pooled executor', async () => {
  const f = fixture()
  const req = f.request()
  req.transactionID = 'unrelated-transaction'
  await accepted(await f.run(req))
  expect(stored().map(row => row.dedupeKey)).toEqual(['exposure:42:1:variantA:visitor:2026-10-31', 'conversion:c:visitor:' + conversion.eventName + ':key'])
  expect(insert).toHaveBeenCalledOnce()
  const exec = insert.mock.calls[0]![0]
  await exec.query('SELECT 1')
  expect(f.execute).toHaveBeenCalledTimes(2)
})
test('null or failed manifest drops the whole request including conversions', async () => {
  const f = fixture()
  f.load.mockResolvedValue(null)
  await accepted(await f.run(f.request()))
  expect(insert).not.toHaveBeenCalled()
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, loadManifest: async () => { throw new Error('manifest down') } }
  await accepted(await f.run(f.request()))
  expect(insert).not.toHaveBeenCalled()
})
test('uses the runtime cache and validates each exposure batch against committed state', async () => {
  const f = fixture()
  await accepted(await f.run(f.request()))
  await accepted(await f.run(f.request()))
  expect(f.load).toHaveBeenCalledOnce()
  expect(f.execute).toHaveBeenCalledTimes(2)
})
test('drops an exposure received exactly at the scheduled end even with a cached manifest', async () => {
  const f = fixture()
  const active = { to: new Date(Date.parse(ts) + 20_000).toISOString(), tz: 'UTC', windows: [] }
  f.manifest.experiments[0] = experiment({ active })
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toMatchObject([{ type: 'exposure' }])
  insert.mockClear()
  vi.setSystemTime(Date.parse(ts) + 20_000)
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toEqual([])
  expect(f.load).toHaveBeenCalledOnce()
  expect(f.warn).toHaveBeenCalledWith({ droppedExposures: 1 }, expect.stringContaining('inactive'))
})
test('drops beacons after a committed pause while the cache still contains the test', async () => {
  const f = fixture()
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toMatchObject([{ type: 'exposure' }])
  insert.mockClear()
  f.execute.mockResolvedValue({ rows: [{ revision: 2, manifest: { ...f.manifest, revision: 2, experiments: [] } }] })
  vi.setSystemTime(Date.parse(ts) + 20_000)
  await accepted(await f.run(f.request({ events: [exposure, { ...exposure, arm: 'control' }] })))
  expect(stored()).toEqual([])
  expect(f.load).toHaveBeenCalledOnce()
  expect(f.warn).toHaveBeenCalledWith({ droppedExposures: 1 }, expect.stringContaining('inactive'))
  await accepted(await f.run(f.request({ events: [exposure, conversion] })))
  expect(stored().map(row => row.type)).toEqual(['conversion'])
})
test('an exposure received before scheduled start is dropped even if validation finishes after it', async () => {
  const f = fixture()
  const start = Date.parse(ts) + 1000
  f.manifest.experiments[0] = experiment({ active: { from: new Date(start).toISOString(), tz: 'UTC', windows: [] } })
  f.options.events.rateLimit = () => { vi.setSystemTime(start); return true }
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toEqual([])
})
test('an exposure received during a pause is dropped if the test resumes before validation', async () => {
  const f = fixture()
  const resume = Date.parse(ts) + 1000
  f.options.events.rateLimit = () => {
    vi.setSystemTime(resume)
    f.execute.mockResolvedValue({ rows: [{ revision: 3, manifest: { ...f.manifest, revision: 3,
      experiments: [experiment({ resumedAt: new Date(resume).toISOString() })] } }] })
    return true
  }
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toEqual([])
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toMatchObject([{ type: 'exposure' }])
})
test('a failed committed state read drops exposures while accepting conversions', async () => {
  const f = fixture()
  f.execute.mockRejectedValueOnce(new Error('database read failed'))
  await accepted(await f.run(f.request()))
  expect(stored().map(row => row.type)).toEqual(['conversion'])
  expect(f.error).toHaveBeenCalledOnce()
})
test('DB failures are logged and return exactly 202 {}, even if logging also fails', async () => {
  const f = fixture()
  insert.mockRejectedValueOnce(new Error('database down'))
  await accepted(await f.run(f.request()))
  expect(f.error).toHaveBeenCalledWith({ err: { name: 'Error', stack: expect.stringContaining('at ') } }, 'Experiments: events endpoint failed')
  f.error.mockImplementation(() => { throw new Error('logger down') })
  insert.mockRejectedValueOnce(new Error('database down'))
  await accepted(await f.run(f.request()))
})
test('individual unrecognized entries are dropped without rejecting a batch', async () => {
  const f = fixture()
  await accepted(await f.run(f.request({ events: [null, [], {}, { type: 'unknown' }, { ...exposure, phase: '1' }, conversion] })))
  expect(stored()).toHaveLength(1)
  expect(stored()[0]?.type).toBe('conversion')
})


test.each(['manual', 'viewport', 'pageview'] as const)('%s exposure freezes configured server dimensions and ignores body attributes', async policy => {
  const f = fixture({ exposurePolicy: policy })
  f.options.events = { rateLimit: false, dimensions: ['campaign', 'amount', 'loggedIn', 'path', 'object', 'array', 'nil', 'missing'] }
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, getUnit: async () => ({ attributes: {
    campaign: 's'.repeat(80), amount: 42, loggedIn: true, path: '/spoof', unconfigured: 'drop',
    object: { nested: true }, array: ['drop'], nil: null,
  } as unknown as Record<string, string | number | boolean> }) }
  const forged = { dimensions: { campaign: 'forged', missing: 'forged' }, attributes: { campaign: 'forged', missing: 'forged' }, campaign: 'forged', path: '/forged', loggedIn: true }
  await accepted(await f.run(f.request({ ...forged, events: [
    { ...exposure, policy, ...forged }, { ...conversion, ...forged }, { ...exposure, policy, arm: 'control', ...forged },
  ] }, { referer: 'https://example.test/article//?ignored=1' })))
  expect(stored().map(row => [row.type, row.dimensions])).toEqual([
    ['exposure', { campaign: 's'.repeat(64), amount: 42, loggedIn: false, path: '/article' }],
    ['conversion', null], ['arm-mismatch', null],
  ])
})

test.each([undefined, [], ['missing'], ['amount']].map(dimensions => ({ dimensions })))('empty dimension selection %j writes null', async ({ dimensions }) => {
  const f = fixture()
  f.options.events = { rateLimit: false, dimensions }
  f.options.runtime.proxyRuntime = { ...f.options.runtime.proxyRuntime, getUnit: async () => ({ attributes: { amount: Infinity } }) }
  await accepted(await f.run(f.request({ events: [{ ...exposure, dimensions: { amount: 1 }, attributes: { amount: 1 } }] })))
  expect(stored()).toMatchObject([{ type: 'exposure', dimensions: null }])
})

test.each(['member', 'non-member', 'timeout', 'missing', 'conversion-only'] as const)(
  'cohort beacon validation with %s lookup', async outcome => {
    const f = fixture({ cohorts: [{ key: 'audience', include: true, sourceClosedAt: null }] })
    const query = vi.fn(async ({ text }: { text: string }) => {
      if (!text.startsWith('WITH')) return { rows: [] }
      if (outcome === 'timeout') throw Object.assign(new Error('cancelled'), { code: '57014' })
      return { rows: outcome === 'member' ? [{ cohort_key: 'audience' }] : [] }
    })
    const connect = vi.fn(async () => ({ query, release: vi.fn() }))
    if (outcome !== 'missing') Object.assign(f.payload.db, { pool: { connect } })
    const body = outcome === 'conversion-only' ? { events: [conversion] }
      : { events: [exposure, { ...exposure, arm: 'control' }] }
    await accepted(await f.run(f.request(body)))
    if (outcome === 'conversion-only') {
      expect(stored().map(row => row.type)).toEqual(['conversion'])
      expect(connect).not.toHaveBeenCalled()
    } else if (outcome === 'member') {
      expect(stored().map(row => [row.type, row.arm])).toEqual([['exposure', 'variantA'], ['arm-mismatch', 'control']])
    } else {
      expect(stored().map(row => [row.type, row.arm])).toEqual([['arm-mismatch', 'variantA']])
    }
    if (outcome !== 'missing' && outcome !== 'conversion-only') {
      expect(connect).toHaveBeenCalledOnce()
      expect(query).toHaveBeenNthCalledWith(3, expect.objectContaining({ values: [['audience'], 'visitor', null] }))
    }
  },
)

test('an unresolved session cannot validate an exclusion-cohort variant beacon', async () => {
  const f = fixture({ cohorts: [{ key: 'audience', include: false, sourceClosedAt: null }] })
  const { runtime } = f.options
  runtime.proxyRuntime = { ...runtime.proxyRuntime, getUnit: () => ({ attributes: {}, sessionUnknown: true }) }
  const connect = vi.fn()
  Object.assign(f.payload.db, { pool: { connect } })
  await accepted(await f.run(f.request({ events: [exposure] })))
  expect(stored()).toEqual([])
  expect(connect).not.toHaveBeenCalled()
})
