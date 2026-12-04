import { expect, test, vi } from 'vitest'
import { pageGuardEnterOperation, pageGuardBeforeOperation } from '../src/hooks/pageGuard.js'
import { createOnInit } from '../src/onInit.js'
import { resolveOptions } from '../src/options.js'
import { defineExperimentsServerRuntime } from '../src/server/serverRuntime.js'
import { fakePayload } from './_fakes/payload.js'
import { sampleOptions } from './collections/fixtures.js'

test.each([undefined, null, true, 'upstream'])('requires an explicit events rate-limit decision (%j)', async rateLimit => {
  const options = sampleOptions()
  Object.assign(options.events, { rateLimit })
  const payload = fakePayload()
  await expect(createOnInit(resolveOptions(options))(payload)).rejects.toThrow('requires events.rateLimit to be a client-address rate limiter')
  expect(payload.dbCalls).toEqual([])
})

test('requires an explicit rate-limit decision when events are omitted', async () => {
  const options = sampleOptions()
  Reflect.deleteProperty(options, 'events')
  await expect(createOnInit(resolveOptions(options))(fakePayload())).rejects.toThrow('requires events.rateLimit')
})

test('requires 32-character signing secrets at plugin startup', async () => {
  const options = sampleOptions()
  options.runtime.proxyRuntime = { ...options.runtime.proxyRuntime, secrets: ['x'.repeat(32), 'x'.repeat(31)] }
  const payload = fakePayload()
  await expect(createOnInit(options)(payload)).rejects.toThrow('Each signing secret must contain at least 32 characters')
  expect(payload.dbCalls).toEqual([])
})

test('validates the visitor lifetime at plugin startup', async () => {
  const options = sampleOptions()
  const proxy = options.runtime.proxyRuntime
  options.runtime.proxyRuntime = { ...proxy, cookie: { ...proxy.cookie, maxAgeDays: 401 } }
  const payload = fakePayload()
  await expect(createOnInit(options)(payload)).rejects.toThrow('cookie.maxAgeDays')
  expect(payload.dbCalls).toEqual([])
})

test.each([
  { warn: true },
  { serverURL: 'https://example.test/site', warn: true },
  { serverURL: 'https://example.test', warn: false },
  { serverURL: 'https://example.test/site', origin: 'https://events.example.test', warn: false },
])('warns at startup if old clients have no public origin (%j)', async ({ serverURL, origin, warn }) => {
  const options = sampleOptions()
  const payload = fakePayload({ config: { serverURL } })
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  const logger = vi.spyOn(payload.logger, 'warn')
  await createOnInit(resolveOptions({ ...options, events: { ...options.events, origin } }))(payload)
  if (warn) expect(logger).toHaveBeenCalledOnce()
  else expect(logger).not.toHaveBeenCalled()
  if (warn) expect(logger).toHaveBeenCalledWith(expect.stringContaining('set events.origin or Payload serverURL'))
})

test('rejects non-Postgres before opening a transaction', async () => {
  const payload = fakePayload()
  Object.assign(payload.db, { packageName: '@payloadcms/db-sqlite' })
  await expect(createOnInit(resolveOptions(sampleOptions()))(payload)).rejects.toThrow('@payloadcms/db-postgres')
  expect(payload.dbCalls).toEqual([])
})

test('rejects disabled transactions', async () => {
  const payload = fakePayload({ transactions: { begin: null } })
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await expect(createOnInit(resolveOptions(sampleOptions()))(payload)).rejects.toThrow('transactions are disabled')
  expect(payload.dbCalls).toEqual([{ method: 'beginTransaction', args: [] }])
})

test.each(['probe-id', 42])('immediately rolls back transaction %j', async id => {
  const payload = fakePayload({ transactions: { begin: id } })
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await createOnInit(resolveOptions(sampleOptions()))(payload)
  expect(payload.dbCalls).toEqual([{ method: 'beginTransaction', args: [] }, { method: 'rollbackTransaction', args: [id] }])
  expect(payload.db.sessions).toEqual({})
})

test('staff rejects default attributesOf and does not leak the probe transaction', async () => {
  const options = resolveOptions(sampleOptions())
  options.attributeKeys = { staff: { type: 'boolean' } }
  options.runtime = defineExperimentsServerRuntime(options.runtime.proxyRuntime, { getPayload: options.runtime.getPayload })
  const payload = fakePayload()
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  expect(options.runtime.attributesOf(null)).toEqual({ loggedIn: false })
  await expect(createOnInit(options)(payload)).rejects.toThrow('`staff` is declared in attributeKeys, so pass an `attributesOf` that identifies staff to defineExperimentsServerRuntime')
  expect(payload.db.sessions).toEqual({})
})

test('staff starts with host-supplied attributesOf', async () => {
  const options = resolveOptions(sampleOptions())
  options.attributeKeys = { staff: { type: 'boolean' } }
  options.runtime = defineExperimentsServerRuntime(options.runtime.proxyRuntime, { getPayload: options.runtime.getPayload, attributesOf: user => ({ staff: Boolean(user) }) })
  const payload = fakePayload()
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await expect(createOnInit(options)(payload)).resolves.toBeUndefined()
})

test('default attributesOf starts when staff is not declared', async () => {
  const options = resolveOptions(sampleOptions())
  options.runtime = defineExperimentsServerRuntime(options.runtime.proxyRuntime, { getPayload: options.runtime.getPayload })
  const payload = fakePayload()
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await expect(createOnInit(options)(payload)).resolves.toBeUndefined()
})

test('the host attributesOf flag survives resolveOptions, so a configured staff host starts', async () => {
  const base = sampleOptions()
  const runtime = defineExperimentsServerRuntime(base.runtime.proxyRuntime, { getPayload: base.runtime.getPayload, attributesOf: user => ({ staff: Boolean(user) }) })
  const options = resolveOptions({ ...base, runtime, attributeKeys: { ...base.attributeKeys, staff: { type: 'boolean' } } })
  const payload = fakePayload()
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await expect(createOnInit(options)(payload)).resolves.toBeUndefined()
})


test.each([
  null, 'country', {}, [1], [''], ['1name'], ['has-dash'], ['has space'], ['a.b'], ['__proto__'],
  ['a'.repeat(41)], Array.from({ length: 9 }, (_, i) => `dim${i}`), ['country', 'country'],
  ...['userid', 'visitorid', 'unitid', 'id', 'email', 'emailaddress', 'sessionid', 'session', 'ip', 'ipaddress', 'phone', 'name',
    'user_id', 'UserID', 'visitor-id', 'unit_id', 'visitor_id', 'sessionId', 'IP', 'email_address', 'ip_address'].map(name => [name]),
].map(dimensions => ({ dimensions })))('onInit rejects invalid events.dimensions %j', async ({ dimensions }) => {
  const options = resolveOptions({ ...sampleOptions(), events: { rateLimit: false, dimensions: dimensions as string[] } })
  const payload = fakePayload()
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await expect(createOnInit(options)(payload)).rejects.toThrow('events.dimensions')
  expect(payload.dbCalls).toEqual([])
})

test.each([undefined, [], ['a'.repeat(40)], ['registrationSource', 'loggedIn', 'staff', 'path', 'device', 'utmSource', 'n2', 'A_']].map(dimensions => ({ dimensions })))('onInit accepts valid dimensions %j', async ({ dimensions }) => {
  const options = resolveOptions({ ...sampleOptions(), events: { rateLimit: false, dimensions } })
  const payload = fakePayload()
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await expect(createOnInit(options)(payload)).resolves.toBeUndefined()
  expect(payload.db.sessions).toEqual({})
})


test.each(['user_id', 'UserID', 'visitor-id', 'sessionId', 'IP'])('identifying dimension variant %s is refused as identifying', async name => {
  const options = resolveOptions({ ...sampleOptions(), events: { rateLimit: false, dimensions: [name] } })
  await expect(createOnInit(options)(fakePayload())).rejects.toThrow(`forbids identifying key: ${name}`)
})

test('onInit reserves metric source ids starting with click:', async () => {
  const options = sampleOptions()
  options.metricSources![0]!.id = 'click:join'
  await expect(createOnInit(options)(fakePayload())).rejects.toThrow('click:')
})


test.each(['puck', 'blocks', 'pages'] as const)('accepts localized publication status for %s registrations at init', async kind => {
  const options = resolveOptions(sampleOptions())
  if (kind === 'puck') options.puck = { enabled: true, collections: ['pages'] }
  if (kind === 'blocks') options.blocks = { collections: [{ slug: 'pages', field: 'layout' }] }
  if (kind === 'pages') options.pages = { collections: [{ slug: 'pages', pathOf: () => '/', findByPath: async () => null }] }
  const fields = [{ name: 'layout', type: 'blocks', localized: true, blocks: [{ slug: 'xpExperiment', fields: [] }] }]
  const payload = fakePayload({ config: { localization: { locales: ['en', 'fr'], defaultLocale: 'en' }, experimental: { localizeStatus: true }, collections: [{ slug: 'pages', fields, versions: { drafts: { localizeStatus: true } } }] } })
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await expect(createOnInit(options)(payload)).resolves.toBeUndefined()
})

test('init puts the entry hook before hooks prepended by a later plugin', async () => {
  const options = resolveOptions(sampleOptions())
  options.puck = { enabled: true, collections: ['pages'] }
  const host = () => undefined
  const collection = { slug: 'pages', hooks: { beforeOperation: [host, pageGuardEnterOperation, pageGuardBeforeOperation] } }
  const payload = fakePayload({ config: { collections: [collection] } })
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await createOnInit(options)(payload)
  expect(collection.hooks.beforeOperation).toEqual([pageGuardEnterOperation, host, pageGuardBeforeOperation])
})


test('disabled Puck registrations keep their host hooks and localized status', async () => {
  const options = resolveOptions(sampleOptions())
  options.puck = { enabled: false, collections: ['pages'] }
  const host = () => undefined
  const collection = { slug: 'pages', versions: { drafts: { localizeStatus: true } }, hooks: { beforeOperation: [host] } }
  const payload = fakePayload({ config: { localization: { locales: ['en', 'fr'], defaultLocale: 'en' }, experimental: { localizeStatus: true }, collections: [collection] } })
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await createOnInit(options)(payload)
  expect(collection.hooks.beforeOperation).toEqual([host])
})


test.each([
  { localization: false, experimental: true, status: true, registered: true },
  { localization: true, experimental: false, status: true, registered: true },
  { localization: true, experimental: true, status: false, registered: true },
  { localization: true, experimental: true, status: true, registered: false },
])('init accepts ineffective or unregistered localized status: %j', async condition => {
  const options = resolveOptions(sampleOptions())
  if (condition.registered) options.puck = { enabled: true, collections: ['pages'] }
  const payload = fakePayload({ config: {
    localization: condition.localization ? { locales: ['en', 'fr'], defaultLocale: 'en' } : false,
    experimental: { localizeStatus: condition.experimental },
    collections: [{ slug: 'pages', versions: { drafts: { localizeStatus: condition.status } } }],
  } })
  Object.assign(payload.db, { packageName: '@payloadcms/db-postgres' })
  await expect(createOnInit(options)(payload)).resolves.toBeUndefined()
})
