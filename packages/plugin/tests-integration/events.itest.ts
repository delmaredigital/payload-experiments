import { expect, test } from 'vitest'
import { NextRequest } from 'next/server.js'
import { pooledExecutor } from '../src/db/executor.js'
import { insertEvents } from '../src/db/events.js'
import { handleEvents } from '../src/endpoints/events.js'
import { encodeUnitCookie } from '../src/runtime/cookie.js'
import { sign } from '../src/runtime/signing.js'
import { resolveExperiments } from '../src/proxy/resolve.js'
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

test('stores browser receipt ages and the marker for reissued visitor cookies', async () => {
  const harness = await createIntegrationHarness()
  try {
    const options = sampleOptions()
    const { secrets } = options.runtime.proxyRuntime
    options.runtime.proxyRuntime = { ...options.runtime.proxyRuntime,
      loadManifest: async () => ({ v: 1, revision: 1, experiments: [], flagDefaults: {}, archivedWinners: {}, archivedPages: {} }) }
    options.events.origin = 'https://example.test'
    const issuedAt = Date.now() - 3000
    const legacy = `legacy-visitor.${sign('xp:unit:legacy-visitor', secrets)}`
    const page = new NextRequest('https://example.test/', { headers: { cookie: `xp=${legacy}` } })
    const upgraded = await resolveExperiments(page, options.runtime.proxyRuntime)
    const send = (cookie: string, origin: string) => handleEvents(fakeReq({ payload: harness.payload,
      headers: { origin, cookie: `xp=${cookie}`, 'content-type': 'text/plain;charset=UTF-8' },
      url: 'http://internal:3000/api/xp/events',
      body: JSON.stringify({ events: [{ type: 'conversion', eventName: 'signup', idempotencyKey: 'signup' }] }),
    }), { options })
    expect((await send(encodeUnitCookie('current-visitor', secrets, issuedAt), 'https://example.test')).status).toBe(202)
    expect((await send(upgraded.setCookies[0]!.value, 'https://example.test')).status).toBe(202)
    expect((await send(encodeUnitCookie('other-visitor', secrets, issuedAt), 'https://sibling.example.test')).status).toBe(202)
    const exec = pooledExecutor(harness.payload)
    const { rows } = await exec.query<{ unitId: string; attributes: { _xp: { unitAgeMs: number | 'legacy' } }; ts: string }>(`SELECT unit_id AS "unitId", attributes, ts FROM "${harness.schemaName}".xp_events ORDER BY unit_id`)
    expect(rows).toEqual([
      { unitId: 'current-visitor', attributes: { _xp: { unitAgeMs: expect.any(Number) } }, ts: expect.anything() },
      { unitId: 'legacy-visitor', attributes: { _xp: { unitAgeMs: 'legacy' } }, ts: expect.anything() },
    ])
    expect(rows[0]!.attributes._xp.unitAgeMs).toBeGreaterThanOrEqual(3000)
    expect(rows[0]!.attributes._xp.unitAgeMs).toBeLessThanOrEqual(new Date(rows[0]!.ts).getTime() - issuedAt)
  } finally { await harness.teardown() }
})
