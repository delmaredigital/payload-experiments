import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { lookupCohortMembership } from '../../src/db/cohortMembership.js'
import { assign } from '../../src/runtime/assign.js'
import { createPostgresCohortLookup } from '../../src/runtime/cohortLookup.js'
import { createPgliteDb } from '../_helpers/pglite.js'
import { experiment, manifest } from '../rsc/helpers.js'

let fixture: Awaited<ReturnType<typeof createPgliteDb>>
const now = new Date('2026-12-04T00:00:00Z')
const executor = () => ({
  async query<R>(sql: string, params?: unknown[]) {
    const { rows } = await fixture.client.query<R>(sql, params)
    return { rows, rowCount: rows.length }
  },
})

beforeAll(async () => {
  fixture = await createPgliteDb()
  await fixture.client.exec(`
    INSERT INTO xp_identities (anonymous_id, user_id, linked_at) VALUES
      ('visitor-a', 'user-a', now()), ('visitor-b', 'user-a', now()), ('visitor-c', 'user-a', now());
    INSERT INTO xp_cohort_members (cohort_key, unit_id, built_at, entered_at, exited_at) VALUES
      ('arm-a', 'visitor-b', now(), now(), NULL),
      ('arm-b', 'visitor-c', now(), now(), NULL),
      ('account', 'user-a', now(), now(), NULL),
      ('exited', 'visitor-a', now(), now(), now()),
      ('unrequested', 'visitor-a', now(), now(), NULL),
      ('arm-a', 'unrelated', now(), now(), NULL);
  `)
}, 60_000)
afterAll(async () => { await fixture?.close() }, 60_000)

test('batches visitor and account keys in one SQL statement and ignores exited members', async () => {
  const exec = executor()
  const query = vi.spyOn(exec, 'query')
  const lookup = (ids: { visitorId?: string; userId?: string }) =>
    lookupCohortMembership(exec, { ...ids, keys: ['arm-a', 'arm-b', 'account', 'exited', 'absent'] })
  expect(await lookup({ visitorId: 'unrelated' })).toEqual(new Set(['arm-a']))
  expect(query).toHaveBeenCalledOnce()
  expect(await lookup({ visitorId: 'visitor-a' })).toEqual(new Set(['arm-a', 'arm-b', 'account']))
  expect(await lookup({ userId: 'user-a' })).toEqual(new Set(['arm-a', 'arm-b', 'account']))
  expect(await lookup({ visitorId: 'unknown' })).toEqual(new Set())
}, 60_000)

test('any linked identity that saw the source arm counts for both include and exclude rules', async () => {
  const found = await lookupCohortMembership(executor(), { keys: ['arm-a', 'arm-b'], visitorId: 'visitor-a' })
  const m = manifest([experiment({ cohorts: [{ key: 'arm-a', include: true, sourceClosedAt: null }] }),
    experiment({ slug: 'exclude', cohorts: [{ key: 'arm-b', include: false, sourceClosedAt: null }] })])
  const cohorts = new Map([...found].map(key => [key, true]))
  const { bySlug } = assign(m, { visitorId: 'visitor-a' }, {}, { now, cohorts })
  expect(bySlug.hero?.arm).toBe('variantA')
  expect(bySlug.exclude).toMatchObject({ arm: 'control', exposable: false })
}, 60_000)

test('the simple lookup round-trips an opaque user id and leaves the session timeout unchanged', async () => {
  const key = '0123456789abcdef'
  const userId = "person'\\$$é"
  await fixture.client.query(`INSERT INTO xp_cohort_members (cohort_key, unit_id, built_at, entered_at)
    VALUES ($1, $2, now(), now())`, [key, userId])
  const query = vi.fn((sql: string) => fixture.client.exec(sql))
  const connect = async () => ({ query, release: vi.fn() })
  const lookup = createPostgresCohortLookup({ pool: { connect } as unknown as Pool })
  const timeoutBefore = await fixture.client.query('SHOW statement_timeout')
  await expect(lookup({ keys: [key], userId })).resolves.toEqual(new Set([key]))
  expect(query).toHaveBeenCalledOnce()
  expect(query.mock.calls[0]![0]).not.toContain(userId)
  expect(await fixture.client.query('SHOW statement_timeout')).toEqual(timeoutBefore)
}, 5_000)

test('a simple query abort with SQLSTATE 57014 restores the session statement timeout', async () => {
  const timeoutBefore = await fixture.client.query('SHOW statement_timeout')
  // PGlite does not interrupt pg_sleep on statement_timeout. Raise the same
  // SQLSTATE to exercise rollback; the Postgres integration test times out a real lookup.
  await expect(fixture.client.exec(`SET LOCAL statement_timeout = 150;
    DO $$ BEGIN
      IF current_setting('statement_timeout') <> '150ms' THEN RAISE EXCEPTION 'Local timeout not applied'; END IF;
      RAISE SQLSTATE '57014';
    END $$`)).rejects.toMatchObject({ code: '57014' })
  expect(await fixture.client.query('SHOW statement_timeout')).toEqual(timeoutBefore)
}, 5_000)
