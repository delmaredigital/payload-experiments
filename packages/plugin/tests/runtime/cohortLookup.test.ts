import type { Pool } from 'pg'
import { afterEach, expect, test, vi } from 'vitest'
import { assign } from '../../src/runtime/assign.js'
import { createPostgresCohortLookup, resolveCohorts } from '../../src/runtime/cohortLookup.js'
import { experiment, manifest } from '../rsc/helpers.js'

afterEach(() => vi.useRealTimers())
const key = '0123456789abcdef'
const otherKey = 'fedcba9876543210'

test('bounds acquisition to 200 ms and releases a connection that arrives late', async () => {
  vi.useFakeTimers()
  const client = { query: vi.fn(), release: vi.fn() }
  const connect = vi.fn(() => new Promise(resolve => setTimeout(() => resolve(client), 300)))
  const lookup = createPostgresCohortLookup({ pool: { connect } as unknown as Pool })
  const onError = vi.fn()
  const result = lookup({ keys: [key], visitorId: 'visitor' }).catch(onError)
  await vi.advanceTimersByTimeAsync(199)
  expect(onError).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await result
  expect(onError).toHaveBeenCalledOnce()
  vi.setSystemTime(Date.now() - 1_000)
  await vi.advanceTimersByTimeAsync(100)
  expect(client.release).toHaveBeenCalledOnce()
  expect(client.query).not.toHaveBeenCalled()
})

const lookupSql = `SET LOCAL statement_timeout = 150; WITH me AS (
    SELECT ('visitor')::text AS id WHERE ('visitor')::text IS NOT NULL
    UNION SELECT (convert_from(decode('75736572', 'hex'), 'UTF8'))::text WHERE (convert_from(decode('75736572', 'hex'), 'UTF8'))::text IS NOT NULL
    UNION SELECT "user_id" FROM "test_schema"."xp_identities" WHERE "anonymous_id" = ('visitor')::text
  ), ids AS (
    SELECT id FROM me
    UNION SELECT "anonymous_id" FROM "test_schema"."xp_identities" WHERE "user_id" IN (SELECT id FROM me)
  )
    SELECT DISTINCT "cohort_key" FROM "test_schema"."xp_cohort_members"
    WHERE "cohort_key" = ANY(ARRAY['${key}', '${otherKey}']::text[]) AND "unit_id" IN (SELECT id FROM ids) AND "exited_at" IS NULL`

test.each([false, true])('uses a single simple query and releases the client (statement timeout=%s)', async timedOut => {
  const timeout = Object.assign(new Error('cancelled'), { code: '57014' })
  const query = vi.fn(async (_sql: string) => {
    if (timedOut) throw timeout
    return [{ command: 'SET', rows: [] }, { command: 'SELECT', rows: [{ cohort_key: key }] }]
  })
  const release = vi.fn()
  const pool = { connect: async () => ({ query, release }) } as unknown as Pool
  const lookup = createPostgresCohortLookup({ pool, schemaName: 'test_schema' })
  const result = lookup({ keys: [key, otherKey], visitorId: 'visitor', userId: 'user' })
  if (timedOut) await expect(result).rejects.toBe(timeout)
  else await expect(result).resolves.toEqual(new Set([key]))
  expect(query).toHaveBeenCalledExactlyOnceWith(lookupSql)
  expect(release).toHaveBeenCalledExactlyOnceWith(undefined)
})

test('the client deadline also covers an in-flight query and discards the connection', async () => {
  vi.useFakeTimers()
  const query = vi.fn(() => new Promise(() => {}))
  const release = vi.fn()
  const connect = async () => ({ query, release })
  const lookup = createPostgresCohortLookup({ pool: { connect } as unknown as Pool })
  const timed = expect(lookup({ keys: [key], visitorId: 'visitor' })).rejects.toThrow('Results budget exhausted')
  await vi.advanceTimersByTimeAsync(200)
  await timed
  expect(query).toHaveBeenCalledOnce()
  expect(release).toHaveBeenCalledExactlyOnceWith(expect.any(Error))
})

test.each([
  { keys: ['bad-key'], visitorId: 'visitor' },
  { keys: [`${key}\n`], visitorId: 'visitor' },
  { keys: [key], visitorId: 'visitor\n' },
  { keys: [key], visitorId: '' },
])('invalid lookup input stays unknown and fails closed for an exclusion rule (%j)', async args => {
  const connect = vi.fn()
  const lookup = createPostgresCohortLookup({ pool: { connect } as unknown as Pool })
  await expect(lookup(args)).rejects.toThrow(/Invalid cohort/)
  const cohorts = await resolveCohorts(lookup, args)
  expect(cohorts).toBeUndefined()
  const m = manifest([experiment({ cohorts: [{ key: args.keys[0]!, include: false, sourceClosedAt: null }] })])
  expect(assign(m, { visitorId: 'visitor' }, {}, { now: new Date(), cohorts }).bySlug.hero).toMatchObject({ arm: 'control', exposable: false })
  expect(connect).not.toHaveBeenCalled()
})
