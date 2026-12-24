import { expect, test } from 'vitest'
import { insertEvents } from '../src/db/events.js'
import { pooledExecutor } from '../src/db/executor.js'
import { trackConversion } from '../src/server/trackConversion.js'
import { sampleOptions } from '../tests/collections/fixtures.js'
import { createIntegrationHarness } from './harness.js'

test('server conversion retries honor retained and event-scoped keys', async () => {
  const harness = await createIntegrationHarness()
  try {
    const runtime = { ...sampleOptions().runtime, getPayload: async () => harness.payload }
    const exec = pooledExecutor(harness.payload)
    const headers = new Headers()
    await insertEvents(exec, [{ type: 'conversion', eventName: 'paid', unitType: 'user', unitId: 'original-user',
      userId: 'original-user', value: 1, ts: new Date().toISOString(), dedupeKey: 'conversion:s:order' }])

    await trackConversion(runtime, { eventName: 'paid', idempotencyKey: 'order', userId: 'retry-user', value: 2, headers })
    await Promise.all(Array.from({ length: 8 }, () =>
      trackConversion(runtime, { eventName: 'shipped', idempotencyKey: 'order', userId: 'new-user', value: 3, headers })))
    await trackConversion(runtime, { eventName: 'returned', idempotencyKey: 'another-order', userId: 'new-user', value: 4, headers })
    await trackConversion(runtime, { eventName: 'paid', idempotencyKey: 'another-order', userId: 'new-user', value: 5, headers })

    const { rows } = await exec.query(`SELECT event_name, unit_id, value::integer AS value
      FROM "${harness.schemaName}".xp_events ORDER BY value`)
    expect(rows).toEqual([
      { event_name: 'paid', unit_id: 'original-user', value: 1 },
      { event_name: 'shipped', unit_id: 'new-user', value: 3 },
      { event_name: 'returned', unit_id: 'new-user', value: 4 },
      { event_name: 'paid', unit_id: 'new-user', value: 5 },
    ])
  } finally { await harness.teardown() }
})
