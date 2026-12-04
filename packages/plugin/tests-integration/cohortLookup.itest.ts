import { NextRequest } from 'next/server.js'
import { createLocalReq } from '../src/payloadCompat.js'
import { Pool } from 'pg'
import { expect, test } from 'vitest'
import { cohortKey } from '../src/cohorts/key.js'
import { cohortMembershipQuery } from '../src/db/cohortMembership.js'
import { insertEvents } from '../src/db/events.js'
import { pooledExecutor } from '../src/db/executor.js'
import { readManifestRow } from '../src/db/manifest.js'
import { xpOptionsFromReq } from '../src/options/fromReq.js'
import { resolveExperiments } from '../src/proxy/resolve.js'
import { createPostgresCohortLookup, defineExperimentsProxyRuntime } from '../src/exports/runtimeProxy.js'
import { encodeUnitCookie } from '../src/runtime/cookie.js'
import { decodeAssignmentsHeader } from '../src/runtime/header.js'
import { linkIdentity } from '../src/server/linkIdentity.js'
import { defineExperimentsServerRuntime } from '../src/server/serverRuntime.js'
import { start } from '../src/transitions/start.js'
import type { DocId } from '../src/types/contracts.js'
import { createIntegrationHarness } from './harness.js'

type Plan = { 'Node Type': string; 'Relation Name'?: string; Plans?: Plan[] }
function scansMembershipTable(plan: Plan): boolean {
  return (plan['Node Type'] === 'Seq Scan' && ['xp_cohort_members', 'xp_identities'].includes(plan['Relation Name'] ?? ''))
    || Boolean(plan.Plans?.some(scansMembershipTable))
}

test('the proxy sees a link committed after the cohort build and probes membership and identities by index', async () => {
  const { payload, pool, schemaName, teardown } = await createIntegrationHarness()
  try {
    const exec = pooledExecutor(payload)
    const manager = await payload.create({ collection: 'users', overrideAccess: true,
      data: { email: 'lookup-manager@example.test', password: 'cohort-integration-only' } })
    const request = () => createLocalReq({ user: { ...manager, collection: 'users' } }, payload)
    const options = xpOptionsFromReq(await request())
    options.cohorts = { proxyLookup: true }
    const metric = await payload.create({ collection: 'xp-metrics', overrideAccess: true,
      data: { name: 'Goal', slug: 'lookup-goal', source: 'binomial', direction: 'increase' } })
    const draft = (slug: string, targeting: Array<Record<string, unknown>> = []) => payload.create({
      collection: 'xp-experiments', overrideAccess: true,
      data: { slug, name: slug, kind: 'code', unitType: 'visitor', exposurePolicy: 'manual', targeting,
        arms: [{ key: 'control', label: 'Original', weight: 1, kind: 'control' }, { key: 'variantA', label: 'Variant A', weight: 99, kind: 'variant' }],
        analysis: { plannedDurationDays: 14, reachPerDay: 100 }, metrics: { primary: metric.id } },
    })
    const launch = async (experimentId: DocId) => start(await request(), { experimentId, options })
    const source = await draft('lookup-source')
    const sourceStart = await launch(source.id)
    await insertEvents(exec, [{ type: 'exposure', experimentId: source.id, phase: 1, arm: 'variantA',
      unitType: 'visitor', unitId: 'earlier-browser', ts: sourceStart.doc.startedAt as string, dedupeKey: 'lookup-source-1' }])
    const criteria = { kind: 'cohort' as const, include: true, experiment: String(source.id), phase: 1, arms: ['variantA'] as ['variantA'] }
    await launch((await draft('lookup-target', [
      { kind: 'cohort', sourceExperiment: source.id, arms: criteria.arms, include: true },
    ])).id)
    const key = cohortKey(criteria)
    const manifest = (await readManifestRow(exec))!.manifest
    const entry = manifest.experiments.find(test => test.slug === 'lookup-target')!
    expect(entry.cohorts).toEqual([{ key, include: true, sourceClosedAt: null }])

    const secret = 'integration-only-experiments-lookup-secret'
    const lookupCohorts = createPostgresCohortLookup({ pool, schemaName })
    const userId = String(manager.id)
    const rt = defineExperimentsProxyRuntime({ secret, apiRoute: '/api', rateLimitUnit: false,
      lookupCohorts, getUnit: () => ({ userId, attributes: {} }), loadManifest: async () => manifest })
    const visit = async () => {
      const visitorId = 'current-browser'
      const cookie = encodeUnitCookie(visitorId, [secret])
      const result = await resolveExperiments(new NextRequest('https://example.test/', { headers: { cookie: `xp_id=${cookie}` } }), rt)
      return decodeAssignmentsHeader(result.requestHeaders.get('x-xp-assignments')!, {
        secrets: [secret], manifest, visitorId, userId,
      })!.bySlug['lookup-target']
    }
    expect(await visit()).toMatchObject({ arm: 'control', exposable: false })
    const server = defineExperimentsServerRuntime(rt, { getPayload: async () => payload })
    const headers = new Headers({ cookie: `xp_id=${encodeUnitCookie('earlier-browser', [secret])}` })
    expect(await linkIdentity(server, { headers, userId, verified: false })).toBe('linked')
    expect(await visit()).toMatchObject({ exposable: true })

    const schema = `"${schemaName}"`
    await pool.query(`INSERT INTO ${schema}.xp_identities (anonymous_id, user_id, linked_at)
      SELECT 'visitor-' || n, 'user-' || n, now() FROM generate_series(1, 10000) n`)
    await pool.query(`INSERT INTO ${schema}.xp_cohort_members (cohort_key, unit_id, built_at, entered_at)
      SELECT $1, 'visitor-' || n, now(), now() FROM generate_series(1, 10000) n`, [key])
    await pool.query(`ANALYZE ${schema}.xp_identities, ${schema}.xp_cohort_members`)
    const { rows } = await pool.query<{ 'QUERY PLAN': Array<{ Plan: Plan }> }>(
      `EXPLAIN (FORMAT JSON) ${cohortMembershipQuery(exec)}`, [[key], 'current-browser', userId])
    expect(scansMembershipTable(rows[0]!['QUERY PLAN'][0]!.Plan)).toBe(false)
  } finally {
    await teardown()
  }
}, 60_000)

test('a timed-out cohort lookup restores the default statement timeout on the same pooled client', async () => {
  const harness = await createIntegrationHarness()
  const lookupPool = new Pool({ ...harness.pool.options, max: 1, statement_timeout: 5_000 })
  try {
    const blocker = await harness.pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query(`LOCK TABLE "${harness.schemaName}".xp_cohort_members IN ACCESS EXCLUSIVE MODE`)
      const client = await lookupPool.connect()
      let defaultTimeout
      try {
        defaultTimeout = (await client.query('SHOW statement_timeout')).rows
      } finally {
        client.release()
      }
      const lookup = createPostgresCohortLookup({ pool: lookupPool, schemaName: harness.schemaName })
      await expect(lookup({ keys: ['0123456789abcdef'], visitorId: 'current-browser' })).rejects.toMatchObject({ code: '57014' })
      const reused = await lookupPool.connect()
      try {
        expect(reused).toBe(client)
        expect((await reused.query('SHOW statement_timeout')).rows).toEqual(defaultTimeout)
      } finally {
        reused.release()
      }
    } finally {
      try { await blocker.query('ROLLBACK') }
      finally { blocker.release() }
    }
  } finally {
    await lookupPool.end()
    await harness.teardown()
  }
}, 60_000)
