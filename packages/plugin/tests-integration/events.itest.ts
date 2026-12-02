import { expect, test } from 'vitest'
import { pooledExecutor } from '../src/db/executor.js'
import { insertEvents } from '../src/db/events.js'
import { handleEvents } from '../src/endpoints/events.js'
import { encodeUnitCookie } from '../src/runtime/cookie.js'
import { sign } from '../src/runtime/signing.js'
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

test('stores browser receipt ages and retains unknown age for legacy visitor cookies', async () => {
  const harness = await createIntegrationHarness()
  try {
    const options = sampleOptions()
    const { secrets } = options.runtime.proxyRuntime
    options.runtime.proxyRuntime = { ...options.runtime.proxyRuntime,
      loadManifest: async () => ({ v: 1, revision: 1, experiments: [], flagDefaults: {}, archivedWinners: {}, archivedPages: {} }) }
    const issuedAt = Date.now() - 3000
    const send = (cookie: string, origin: string) => handleEvents(fakeReq({ payload: harness.payload,
      headers: { origin, cookie: `xp=${cookie}` },
      body: JSON.stringify({ events: [{ type: 'conversion', eventName: 'signup', idempotencyKey: 'signup' }] }),
    }), { options })
    expect((await send(encodeUnitCookie('current-visitor', secrets, issuedAt), 'https://example.test')).status).toBe(202)
    expect((await send(`legacy-visitor.${sign('xp:unit:legacy-visitor', secrets)}`, 'https://example.test')).status).toBe(202)
    expect((await send(encodeUnitCookie('other-visitor', secrets, issuedAt), 'https://sibling.example.test')).status).toBe(202)
    const exec = pooledExecutor(harness.payload)
    const { rows } = await exec.query<{ unitId: string; attributes: { _xp: { unitAgeMs: number | null } }; ts: string }>(`SELECT unit_id AS "unitId", attributes, ts FROM "${harness.schemaName}".xp_events ORDER BY unit_id`)
    expect(rows).toEqual([
      { unitId: 'current-visitor', attributes: { _xp: { unitAgeMs: expect.any(Number) } }, ts: expect.anything() },
      { unitId: 'legacy-visitor', attributes: { _xp: { unitAgeMs: null } }, ts: expect.anything() },
    ])
    expect(rows[0]!.attributes._xp.unitAgeMs).toBeGreaterThanOrEqual(3000)
    expect(rows[0]!.attributes._xp.unitAgeMs).toBeLessThanOrEqual(new Date(rows[0]!.ts).getTime() - issuedAt)
  } finally { await harness.teardown() }
})
