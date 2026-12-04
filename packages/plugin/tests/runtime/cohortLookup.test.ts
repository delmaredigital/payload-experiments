import type { Pool } from 'pg'
import { afterEach, expect, test, vi } from 'vitest'
import { createPostgresCohortLookup } from '../../src/runtime/cohortLookup.js'

afterEach(() => vi.useRealTimers())

test('bounds acquisition to 200 ms and releases a connection that arrives late', async () => {
  vi.useFakeTimers()
  const client = { query: vi.fn(), release: vi.fn() }
  const connect = vi.fn(() => new Promise(resolve => setTimeout(() => resolve(client), 300)))
  const lookup = createPostgresCohortLookup({ pool: { connect } as unknown as Pool })
  const onError = vi.fn()
  const result = lookup({ keys: ['key'], visitorId: 'visitor' }).catch(onError)
  await vi.advanceTimersByTimeAsync(199)
  expect(onError).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await result
  expect(onError).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(100)
  expect(client.release).toHaveBeenCalledOnce()
  expect(client.query).not.toHaveBeenCalled()
})

test('uses a 150 ms statement timeout and a single schema-qualified lookup statement', async () => {
  vi.useFakeTimers()
  const query = vi.fn(async ({ text }: { text: string }) =>
    ({ rows: text.startsWith('WITH') ? [{ cohort_key: 'one' }] : [] }))
  const release = vi.fn()
  const pool = { connect: async () => ({ query, release }) } as unknown as Pool
  const lookup = createPostgresCohortLookup({ pool, schemaName: 'test_schema' })
  await expect(lookup({ keys: ['one', 'two'], visitorId: 'visitor', userId: 'user' })).resolves.toEqual(new Set(['one']))
  expect(query.mock.calls.map(([arg]) => arg.text)).toEqual([
    'BEGIN', 'SET LOCAL statement_timeout = 150', expect.stringContaining('"test_schema"."xp_cohort_members"'), 'COMMIT',
  ])
  expect(query.mock.calls[2]?.[0]).toMatchObject({ values: [['one', 'two'], 'visitor', 'user'] })
  expect(release).toHaveBeenCalledOnce()
})
