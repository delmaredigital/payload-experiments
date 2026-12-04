import { expect, test, vi } from 'vitest'
import { NextRequest } from 'next/server.js'
import { pooledExecutor } from '../src/db/executor.js'
import { insertEvents } from '../src/db/events.js'
import { metricEventRows } from '../src/db/results.js'
import { buildEndpoints } from '../src/endpoints/index.js'
import { handleEvents } from '../src/endpoints/events.js'
import { encodeUnitCookie } from '../src/runtime/cookie.js'
import { sign } from '../src/runtime/signing.js'
import { createPostgresManifestLoader } from '../src/runtime/loaders.js'
import { resolveExperiments } from '../src/proxy/resolve.js'
import { withTransition } from '../src/transitions/kernel.js'
import type { Manifest } from '../src/types/manifest.js'
import type { ExperimentSchedule, PauseInterval } from '../src/schedule/types.js'
import { fakeReq } from '../tests/_fakes/req.js'
import { sampleOptions } from '../tests/collections/fixtures.js'
import { createIntegrationHarness } from './harness.js'

test('concurrent event retries insert exactly one dedupe key', async () => {
  const harness = await createIntegrationHarness()
  try {
    const exec = pooledExecutor(harness.payload)
    const row = { type: 'conversion' as const, unitId: 'visitor', unitType: 'visitor' as const, value: 1, dedupeKey: 'conversion:s:concurrent', ts: new Date().toISOString() }
    const counts = await Promise.all(Array.from({ length: 12 }, () => insertEvents(exec, [row])))
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1)
    expect((await exec.query('SELECT count(*)::integer AS count FROM "' + harness.schemaName + '".xp_events')).rows).toEqual([{ count: 1 }])
  } finally { await harness.teardown() }
})

test('stores receipt ages and accepts both legacy cookie formats until the cutoff', async () => {
  const harness = await createIntegrationHarness()
  try {
    const options = sampleOptions()
    const { secrets } = options.runtime.proxyRuntime
    options.runtime.proxyRuntime = { ...options.runtime.proxyRuntime,
      loadManifest: async () => ({ v: 1, revision: 1, experiments: [], flagDefaults: {}, archivedWinners: {}, archivedPages: {} }) }
    options.events.origin = 'https://example.test'
    const cutoff = Date.parse('2028-01-07')
    vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(cutoff - 1)
    const issuedAt = Date.now() - 3000
    const legacy = `legacy-visitor.${sign('xp:unit:legacy-visitor', secrets)}`
    const page = new NextRequest('https://example.test/', { headers: { cookie: `xp=${legacy}` } })
    const upgraded = await resolveExperiments(page, options.runtime.proxyRuntime)
    const send = (cookie: string, origin: string, key = 'signup') => handleEvents(fakeReq({ payload: harness.payload,
      headers: { origin, cookie: `xp=${cookie}`, 'content-type': 'text/plain;charset=UTF-8' },
      url: 'http://internal:3000/api/xp/events',
      body: JSON.stringify({ events: [{ type: 'conversion', eventName: 'signup', idempotencyKey: key }] }),
    }), { options })
    expect((await send(encodeUnitCookie('current-visitor', secrets, issuedAt), 'https://example.test')).status).toBe(202)
    expect((await send(legacy, 'https://example.test')).status).toBe(202)
    expect((await send(upgraded.setCookies[0]!.value, 'https://example.test', 'upgraded')).status).toBe(202)
    vi.setSystemTime(cutoff)
    expect((await send(legacy, 'https://example.test', 'after-cutoff')).status).toBe(401)
    expect((await send(upgraded.setCookies[0]!.value, 'https://example.test', 'after-upgrade-cutoff')).status).toBe(401)
    expect((await send(encodeUnitCookie('other-visitor', secrets, issuedAt), 'https://sibling.example.test')).status).toBe(202)
    const exec = pooledExecutor(harness.payload)
    const { rows } = await exec.query<{ unitId: string; attributes: { _xp: { unitAgeMs: number | 'legacy' } }; ts: string }>(`SELECT unit_id AS "unitId", attributes, ts FROM "${harness.schemaName}".xp_events ORDER BY unit_id`)
    expect(rows).toEqual([
      { unitId: 'current-visitor', attributes: { _xp: { unitAgeMs: expect.any(Number) } }, ts: expect.anything() },
      { unitId: 'legacy-visitor', attributes: { _xp: { unitAgeMs: 'legacy' } }, ts: expect.anything() },
      { unitId: 'legacy-visitor', attributes: { _xp: { unitAgeMs: 'legacy' } }, ts: expect.anything() },
    ])
    expect(rows[0]!.attributes._xp.unitAgeMs).toBeGreaterThanOrEqual(3000)
    expect(rows[0]!.attributes._xp.unitAgeMs).toBeLessThanOrEqual(new Date(rows[0]!.ts).getTime() - issuedAt)
  } finally { vi.useRealTimers(); await harness.teardown() }
})

test('a signed-in browser without a visitor cookie writes only user events', async () => {
  const harness = await createIntegrationHarness()
  try {
    const { payload } = harness
    const account = await payload.create({ collection: 'users', overrideAccess: true,
      data: { email: 'reader@example.test', password: 'integration-test-only' } })
    const options = sampleOptions()
    options.runtime.getUser = async () => account
    const experiments = await Promise.all((['user', 'visitor'] as const).map(async unitType => {
      const { id, slug } = await payload.create({ collection: 'xp-experiments', overrideAccess: true,
        data: { name: unitType, slug: `${unitType}-test`, kind: 'code', unitType, exposurePolicy: 'manual' } })
      return { id, slug, unitType, kind: 'code', exposurePolicy: 'manual', phase: 1, phaseKind: 'test',
        status: 'running', seed: 'events-it|', coverage: 1, deferrable: false, targeting: [],
        arms: [{ key: 'control', kind: 'control', weight: 100 }] } as const
    }))
    const manifest: Manifest = { v: 1, revision: 1, experiments: experiments.map(exp => ({ ...exp, arms: [...exp.arms], targeting: [] })),
      flagDefaults: {}, archivedWinners: {}, archivedPages: {} }
    await payload.updateGlobal({ slug: 'xp-state', overrideAccess: true, data: { revision: manifest.revision, manifest } })
    options.runtime.proxyRuntime = { ...options.runtime.proxyRuntime, loadManifest: async () => manifest }
    const limiter = vi.fn(() => true)
    options.events.rateLimit = limiter
    const endpoint = buildEndpoints({ options }).find(route => route.path === '/xp/events')!
    const userId = String(account.id)
    const from = new Date(Date.now() - 1000)
    const req = fakeReq({ payload, headers: { 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ events: [
        ...experiments.map(exp => ({ type: 'exposure', experiment: exp.slug, phase: 1, policy: 'manual', arm: 'control' })),
        { type: 'conversion', eventName: 'signup', idempotencyKey: 'signup' },
      ] }) })
    expect((await endpoint.handler(req)).status).toBe(202)
    expect(limiter).toHaveBeenCalledExactlyOnceWith({ req, unitId: userId, unitType: 'user' })
    const exec = pooledExecutor(payload)
    const { rows } = await exec.query(`SELECT type, unit_id, unit_type FROM "${harness.schemaName}".xp_events ORDER BY type::text`)
    expect(rows).toEqual([{ type: 'conversion', unit_id: userId, unit_type: 'user' }, { type: 'exposure', unit_id: userId, unit_type: 'user' }])
    const query = { eventName: 'signup', from, to: new Date(Date.now() + 1000) }
    expect(await metricEventRows(exec, { ...query, userIds: [userId] })).toMatchObject([{ unitId: userId, userId, value: 1 }])
    expect(await metricEventRows(exec, { ...query, userIds: [userId], forVisitors: true })).toEqual([])
    expect(await metricEventRows(exec, { ...query, unitIds: [userId], forVisitors: true })).toEqual([])
  } finally { await harness.teardown() }
})

test('committed pause and schedule bounds discard browser exposures while the runtime cache is warm', async () => {
  const harness = await createIntegrationHarness()
  try {
    const { payload, pool, schemaName } = harness
    const startAt = '2030-12-07T14:00:00.000Z', endAt = '2030-12-07T15:00:00.000Z'
    const schedule: ExperimentSchedule = { startAt, endAt, timeZone: 'America/New_York', windows: [] }
    const seed = 'schedule-it|'
    const arms = [{ key: 'control', kind: 'control', label: 'Original', weight: 0 },
      { key: 'variantA', kind: 'variant', label: 'Variant A', weight: 100 }]
    const { id, slug } = await payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
      name: 'Scheduled exposure test', slug: 'schedule-events', kind: 'code', unitType: 'visitor', exposurePolicy: 'manual', arms,
    } })
    // Use the transition kernel so status and compiled manifest commit together.
    // The pause and resume endpoints themselves are covered by the transition lane.
    const scope = { experimentId: id }
    const { result: phase } = await withTransition(fakeReq({ payload }), scope, async ({ req }) => {
      await payload.update({ collection: 'xp-experiments', id, req, overrideAccess: true,
        data: { status: 'running', phase: 1, startedAt: startAt, seed, allocation: 100 } })
      return payload.create({ collection: 'xp-phases', req, overrideAccess: true, data: {
        experiment: id, phase: 1, phaseKind: 'test', startedAt: startAt, seed, arms, allocation: 100, targeting: [], schedule,
      } })
    })

    const options = sampleOptions()
    const loadManifest = vi.fn(createPostgresManifestLoader({ pool, schemaName }))
    let now = new Date(Date.parse(startAt) - 1)
    const proxy = { ...options.runtime.proxyRuntime, now: () => now, loadManifest }
    options.runtime.proxyRuntime = proxy
    const send = (unit: string) => handleEvents(fakeReq({ payload, headers: {
      'sec-fetch-site': 'same-origin', cookie: `xp=${encodeUnitCookie(unit, proxy.secrets, now.getTime())}`,
    }, body: JSON.stringify({ events: [{ type: 'exposure', experiment: slug, phase: 1, arm: 'variantA', policy: 'manual' }] }) }), { options })
    const setStatus = (status: 'paused' | 'running', pause: PauseInterval) => withTransition(fakeReq({ payload }), scope, async ({ req }) => {
      await payload.update({ collection: 'xp-experiments', id, req, overrideAccess: true, data: { status } })
      await payload.update({ collection: 'xp-phases', id: phase.id, req, overrideAccess: true, data: { pauses: [pause] } })
    })
    expect((await send('before-start')).status).toBe(202)
    now = new Date(startAt)
    expect((await send('active')).status).toBe(202)
    const pause = { from: new Date(now.getTime() + 1).toISOString(), by: 'editor' }
    await setStatus('paused', pause)
    now = new Date(now.getTime() + 20_000)
    expect((await send('paused')).status).toBe(202)
    options.events.rateLimit = async () => {
      now = new Date(now.getTime() + 1)
      await setStatus('running', { ...pause, to: now.toISOString() })
      return true
    }
    expect((await send('resuming')).status).toBe(202)
    options.events.rateLimit = false
    expect((await send('resumed')).status).toBe(202)
    now = new Date(endAt)
    expect((await send('ended')).status).toBe(202)
    expect(loadManifest).toHaveBeenCalledOnce()
    const { rows } = await pooledExecutor(payload).query(`SELECT type, unit_id FROM "${schemaName}".xp_events ORDER BY unit_id`)
    expect(rows).toEqual([{ type: 'exposure', unit_id: 'active' }, { type: 'exposure', unit_id: 'resumed' }])
  } finally { await harness.teardown() }
})
