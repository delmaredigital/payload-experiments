import { expect, test } from 'vitest'
import { runResults } from '../src/server/runResults.js'
import { insertIdentity } from '../src/db/identities.js'
import { insertEvents, type EventRow } from '../src/db/events.js'
import { pooledExecutor } from '../src/db/executor.js'
import { createIntegrationHarness } from './harness.js'
import type { Snapshot } from '../src/types/snapshot.js'

// Written for the merged-main Postgres train; never run in the feature lane.
test.each([['events:signup', 'signup'], ['click:join', 'click:join']])('runResults aggregates %s with frozen phase config and user_id despite a visitor cookie', async (source, eventName) => {
  const harness = await createIntegrationHarness()
  try {
    const { payload } = harness
    const experiment = await payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
      name: 'Results user', slug: 'results-user', kind: 'code', unitType: 'user', exposurePolicy: 'manual',
    } })
    const start = new Date(Date.now() - 86_400_000).toISOString()
    await payload.create({ collection: 'xp-phases', overrideAccess: true, data: {
      experiment: experiment.id, phase: 1, phaseKind: 'test', startedAt: start, seed: 'results-it|', allocation: 100,
      arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50 }, { key: 'variantA', label: 'Variant', kind: 'variant', weight: 50 }],
      metricDefinitions: [{ metricId: 'frozen', name: 'Frozen signup', kind: 'binomial', source, role: 'primary', direction: 'increase', attributionWindowHours: 168, minSampleSize: 150 }],
      analysis: { method: 'sequential', cuped: 'off', minExposuresPerArm: 200, plannedDurationDays: 14, sequentialTuningParameter: 5000 },
    } })
    await payload.update({ collection: 'xp-experiments', id: experiment.id, overrideAccess: true, context: { xpTransition: true },
      data: { status: 'running', phase: 1, analysis: { method: 'bayesian', attributionWindowHours: 1 } } })
    const exec = pooledExecutor(payload)
    await insertEvents(exec, [
      { type: 'exposure', experimentId: experiment.id, phase: 1, arm: 'control', unitId: 'user-a', unitType: 'user', ts: start, dedupeKey: 'results-it-a' },
      { type: 'exposure', experimentId: experiment.id, phase: 1, arm: 'variantA', unitId: 'user-b', unitType: 'user', ts: start, dedupeKey: 'results-it-b' },
      { type: 'conversion', unitId: 'visitor-cookie', userId: 'user-a', unitType: 'visitor', eventName, value: 1,
        ts: new Date(Date.parse(start) + 2 * 3_600_000).toISOString(), dedupeKey: 'results-it-conversion' },
    ])
    expect(await runResults(payload, { experimentId: experiment.id })).toMatchObject({ ran: 1, skipped: 0, processedIds: [experiment.id] })
    const { docs } = await payload.find({ collection: 'xp-results-snapshots', overrideAccess: true, where: { experiment: { equals: experiment.id } } })
    expect(docs).toHaveLength(1)
    const snapshot = docs[0]!.snapshot as import('../src/types/snapshot.js').Snapshot
    expect(snapshot.method).toBe('sequential')
    expect(snapshot.metrics[0]!.name).toBe('Frozen signup')
    expect(snapshot.metrics[0]!.perArm.find(arm => arm.arm === 'control')!.converters).toBe(1)
    expect(snapshot.exposures.total).toBe(2)
  } finally { await harness.teardown() }
}, 60_000)

test('a visitor conversion credits its exposed browser after account proof makes its link ineligible', async () => {
  const harness = await createIntegrationHarness()
  try {
    const { payload } = harness
    const experiment = await payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
      name: 'Own browser credit', slug: 'own-browser-credit', kind: 'code', unitType: 'visitor', exposurePolicy: 'manual',
    } })
    const start = Date.now() - 86_400_000, proof = start + 2000
    await payload.create({ collection: 'xp-phases', overrideAccess: true, data: {
      experiment: experiment.id, phase: 1, phaseKind: 'test', startedAt: new Date(start).toISOString(), seed: 'own-credit-it|', allocation: 100,
      arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50 }, { key: 'variantA', label: 'Variant', kind: 'variant', weight: 50 }],
      metricDefinitions: [{ metricId: 'signup', name: 'Signup', kind: 'binomial', source: 'events:signup', role: 'primary', direction: 'increase', attributionWindowHours: 168, minSampleSize: 150 }],
      analysis: { method: 'sequential', cuped: 'off', minExposuresPerArm: 200, plannedDurationDays: 14, sequentialTuningParameter: 5000 },
    } })
    await payload.update({ collection: 'xp-experiments', id: experiment.id, overrideAccess: true, context: { xpTransition: true }, data: { status: 'running', phase: 1 } })
    const exec = pooledExecutor(payload)
    await insertIdentity(exec, { anonymousId: 'own-browser', userId: 'own-user', verified: false })
    await insertIdentity(exec, { anonymousId: 'unexposed-proof', userId: 'own-user', verified: true })
    await exec.query('UPDATE "' + harness.schemaName + '".xp_identities SET verified_at = $1 WHERE anonymous_id = $2', [new Date(proof).toISOString(), 'unexposed-proof'])
    await insertEvents(exec, [
      { type: 'exposure', experimentId: experiment.id, phase: 1, arm: 'control', unitId: 'own-browser', unitType: 'visitor', ts: new Date(start + 1000).toISOString(), dedupeKey: 'own-credit-exposure' },
      { type: 'exposure', experimentId: experiment.id, phase: 1, arm: 'variantA', unitId: 'other-browser', unitType: 'visitor', ts: new Date(start + 1000).toISOString(), dedupeKey: 'own-credit-other' },
      { type: 'conversion', unitId: 'own-browser', userId: 'own-user', unitType: 'visitor', eventName: 'signup', value: 1, ts: new Date(proof + 1000).toISOString(), dedupeKey: 'own-credit-conversion' },
    ])
    expect(await runResults(payload, { experimentId: experiment.id, sweep: false })).toMatchObject({ ran: 1, failed: 0, unavailableMetrics: [] })
    const { docs } = await payload.find({ collection: 'xp-results-snapshots', overrideAccess: true, where: { experiment: { equals: experiment.id } } })
    expect(docs).toHaveLength(1)
    const snapshot = docs[0]!.snapshot as import('../src/types/snapshot.js').Snapshot
    expect(snapshot.metrics[0]!.perArm.map(arm => arm.converters)).toEqual([1, 0])
    expect(snapshot.exposures).toMatchObject({ total: 2, identityConflictShare: 0 })
  } finally { await harness.teardown() }
}, 60_000)

test.each(['exposure', 'conversion'] as const)('browser %s health includes returning visitors with reissued IDs', async type => {
  const harness = await createIntegrationHarness()
  try {
    const { payload } = harness
    const experiment = await payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
      name: 'Recent activity', slug: 'recent-activity', kind: 'code', unitType: 'visitor', exposurePolicy: 'manual',
    } })
    const start = Date.now() - 86_400_000
    const exposureTs = new Date(start).toISOString()
    const conversionTs = new Date(start + 500).toISOString()
    await payload.create({ collection: 'xp-phases', overrideAccess: true, data: {
      experiment: experiment.id, phase: 1, phaseKind: 'test', startedAt: exposureTs, seed: 'activity-it|', allocation: 100,
      arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50 }, { key: 'variantA', label: 'Variant', kind: 'variant', weight: 50 }],
      metricDefinitions: [{ metricId: 'signup', name: 'Signup', kind: 'binomial', source: 'events:signup', role: 'primary', direction: 'increase', attributionWindowHours: 168, minSampleSize: 150 }],
      analysis: { method: 'sequential', cuped: 'off', minExposuresPerArm: 200, plannedDurationDays: 14, sequentialTuningParameter: 5000 },
    } })
    await payload.update({ collection: 'xp-experiments', id: experiment.id, overrideAccess: true, context: { xpTransition: true },
      data: { status: 'running', phase: 1 } })
    const exec = pooledExecutor(payload)
    const rows = ['control', 'variantA'].flatMap(arm => Array.from({ length: 40 }, (_, index): EventRow[] => {
      const unitId = `${arm}-${index}`
      const unitAgeMs = index < (arm === 'control' ? 4 : 30) ? 2_000 : 'legacy'
      const attributes = { _xp: { unitAgeMs } }
      return [
        { type: 'exposure', experimentId: experiment.id, phase: 1, arm, unitId, unitType: 'visitor', ts: exposureTs,
          dedupeKey: `show-${unitId}`, ...(type === 'exposure' && { attributes }) },
        { type: 'conversion', unitId, unitType: 'visitor', eventName: 'signup', value: 1, ts: conversionTs,
          dedupeKey: `signup-${unitId}`, ...(type === 'conversion' && { attributes }) },
      ]
    }).flat())
    await insertEvents(exec, rows)
    expect(await runResults(payload, { experimentId: experiment.id, sweep: false })).toMatchObject({ ran: 1, failed: 0 })
    const { docs } = await payload.find({ collection: 'xp-results-snapshots', overrideAccess: true, where: { experiment: { equals: experiment.id } } })
    expect(docs[0]!.snapshot as Snapshot).toMatchObject({
      health: [{ code: 'rapid-browser-events' }], verdict: { code: 'collecting' }, srm: { flagged: false },
      exposures: { total: 80, perArm: { control: 40, variantA: 40 } },
    })
  } finally { await harness.teardown() }
}, 60_000)

// Revenue from the account owner must never reach an earlier unverified browser.
test('attack registration keeps its own event but not the victim later revenue', async () => {
  const harness = await createIntegrationHarness()
  try {
    const { payload } = harness
    const experiment = await payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
      name: 'Identity attack', slug: 'identity-attack', kind: 'code', unitType: 'visitor', exposurePolicy: 'manual',
    } })
    const start = Date.now() - 86_400_000, proof = start + 10_000
    await payload.create({ collection: 'xp-phases', overrideAccess: true, data: {
      experiment: experiment.id, phase: 1, phaseKind: 'test', startedAt: new Date(start).toISOString(), seed: 'identity-it|', allocation: 100,
      arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50 }, { key: 'variantA', label: 'Variant', kind: 'variant', weight: 50 }],
      metricDefinitions: [{ metricId: 'revenue', name: 'Revenue', kind: 'revenue', source: 'revenue', keyedBy: 'user', role: 'primary', direction: 'increase', attributionWindowHours: 168, minSampleSize: 150 }],
      analysis: { method: 'sequential', cuped: 'off', minExposuresPerArm: 200, plannedDurationDays: 14, sequentialTuningParameter: 5000 },
    } })
    await payload.update({ collection: 'xp-experiments', id: experiment.id, overrideAccess: true, context: { xpTransition: true }, data: { status: 'running', phase: 1 } })
    const exec = pooledExecutor(payload)
    await insertIdentity(exec, { anonymousId: 'attacker', userId: 'victim', verified: false })
    await insertIdentity(exec, { anonymousId: 'owner-browser', userId: 'victim', verified: true })
    await exec.query('UPDATE "' + harness.schemaName + '".xp_identities SET verified_at = $1 WHERE anonymous_id = $2', [new Date(proof).toISOString(), 'owner-browser'])
    await insertEvents(exec, [
      { type: 'exposure', experimentId: experiment.id, phase: 1, arm: 'control', unitId: 'attacker', unitType: 'visitor', ts: new Date(start + 1000).toISOString(), dedupeKey: 'attack-x' },
      { type: 'exposure', experimentId: experiment.id, phase: 1, arm: 'variantA', unitId: 'owner-browser', unitType: 'visitor', ts: new Date(start + 2000).toISOString(), dedupeKey: 'attack-y' },
    ])
    const options = payload.config.custom!.xp as import('../src/types/contracts.js').ResolvedOptions
    options.metricSources!.find(source => source.id === 'revenue')!.query = async () => [
      { unitId: 'victim', value: 1, ts: new Date(proof - 1) },
      { unitId: 'victim', value: 500, ts: new Date(proof + 1) },
    ]
    expect(await runResults(payload, { experimentId: experiment.id, sweep: false })).toMatchObject({ ran: 1, failed: 0, unavailableMetrics: [] })
    const { docs } = await payload.find({ collection: 'xp-results-snapshots', overrideAccess: true, where: { experiment: { equals: experiment.id } } })
    const snapshot = docs[0]!.snapshot as import('../src/types/snapshot.js').Snapshot
    expect(snapshot.metrics[0]!.perArm.map(arm => arm.sum)).toEqual([1, 500])
  } finally { await harness.teardown() }
}, 60_000)
