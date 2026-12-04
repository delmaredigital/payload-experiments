import { expect, test } from 'vitest'
import { insertEvents, type EventRow } from '../src/db/events.js'
import { pooledExecutor } from '../src/db/executor.js'
import { metricEventRows, phaseExposureRows } from '../src/db/results.js'
import { firstExposures, perUnitValues } from '../src/results/aggregate.js'
import { runResults } from '../src/server/runResults.js'
import type { Snapshot } from '../src/types/snapshot.js'
import { createIntegrationHarness } from './harness.js'

// Train-only: real Postgres, in the harness's fresh disposable schema.
test('attribution window end and endedAt are half-open, including the exposure cut-off', async () => {
  const harness = await createIntegrationHarness()
  try {
    const experiment = await harness.payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
      name: 'Window', slug: 'window', kind: 'code', unitType: 'visitor', exposurePolicy: 'manual',
    } })
    const exec = pooledExecutor(harness.payload)
    const start = Date.parse('2026-10-31T00:00:00.123Z')
    const hour = 3_600_000
    const endedAt = start + 2 * hour
    let serial = 0
    const row = (unitId: string, ts: number, overrides: Partial<EventRow> = {}): EventRow => ({
      type: 'exposure', experimentId: experiment.id, phase: 1, arm: 'control', unitId, unitType: 'visitor',
      ts: new Date(ts).toISOString(), dedupeKey: `window-${++serial}`, ...overrides,
    })
    const conversion = (unitId: string, ts: number, value: number) => row(unitId, ts, { type: 'conversion', eventName: 'window', value, experimentId: null, phase: null, arm: null } as unknown as Partial<EventRow>)
    await insertEvents(exec, [
      row('window-bound', start),
      row('phase-bound', start + hour + 1),
      row('at-end', endedAt), row('after-end', endedAt + 1),
      row('window-bound', endedAt, { arm: 'variantA' }),
      conversion('window-bound', start - 1, 100),
      conversion('window-bound', start, 2),
      conversion('window-bound', start + hour - 1, 3),
      conversion('window-bound', start + hour, 100),
      conversion('phase-bound', endedAt - 1, 7),
      conversion('phase-bound', endedAt, 100),
      conversion('phase-bound', endedAt + 1, 100),
    ])
    const exposures = await phaseExposureRows(exec, { experimentId: experiment.id, phase: 1, endedAt })
    expect(exposures).toEqual([
      { unitId: 'window-bound', arm: 'control', ts: start },
      { unitId: 'phase-bound', arm: 'control', ts: start + hour + 1 },
    ])
    const exposed = firstExposures(exposures, { endedAt })
    expect(exposed.excludedMultiArm).toBe(0)
    const allRows = await phaseExposureRows(exec, { experimentId: experiment.id, phase: 1 })
    expect(firstExposures(allRows, { endedAt })).toEqual(exposed)
    const events = await metricEventRows(exec, { eventName: 'window', from: start - 1, to: endedAt + hour })
    expect([...perUnitValues(exposed.units, events, { kind: 'revenue', windowHours: 1, endedAt })]).toEqual([
      ['window-bound', 5], ['phase-bound', 7],
    ])
    const bounded = await metricEventRows(exec, { eventName: 'window', from: start, to: endedAt })
    expect(bounded.every(event => typeof event.ts === 'number' && event.ts >= start && event.ts < endedAt)).toBe(true)
    expect([...perUnitValues(exposed.units, bounded, { kind: 'revenue', windowHours: 1, endedAt })]).toEqual([
      ['window-bound', 5], ['phase-bound', 7],
    ])
  } finally { await harness.teardown() }
}, 60_000)

test('real Postgres drops cached exposures inside pauses and off windows while crediting conversions during a pause', async () => {
  const harness = await createIntegrationHarness()
  try {
    const { payload } = harness
    const experiment = await payload.create({ collection: 'xp-experiments', overrideAccess: true, data: {
      name: 'Active windows', slug: 'active-windows', kind: 'code', unitType: 'visitor', exposurePolicy: 'manual',
    } })
    const day = 86_400_000, hour = 3_600_000
    const previousWeek = new Date(Date.now() - 7 * day)
    const saturday = Date.UTC(previousWeek.getUTCFullYear(), previousWeek.getUTCMonth(), previousWeek.getUTCDate())
      - ((previousWeek.getUTCDay() + 1) % 7) * day
    const stamp = (hours: number) => new Date(saturday + hours * hour).toISOString()
    await payload.create({ collection: 'xp-phases', overrideAccess: true, data: {
      experiment: experiment.id, phase: 1, phaseKind: 'test', startedAt: stamp(0), seed: 'active|', allocation: 100,
      schedule: { timeZone: 'UTC', endAt: stamp(44), windows: [{ days: ['sat', 'sun'], from: '09:00', to: '21:00' }] },
      pauses: [{ from: stamp(10), to: stamp(35), by: 'manager' }],
      arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50 }, { key: 'variantA', label: 'Variant', kind: 'variant', weight: 50 }],
      metricDefinitions: [{ metricId: 'signup', name: 'Signup', kind: 'binomial', source: 'events:signup', role: 'primary', direction: 'increase', attributionWindowHours: 168, minSampleSize: 150 }],
      analysis: { method: 'sequential', cuped: 'off', minExposuresPerArm: 200, plannedDurationDays: 14 },
    } })
    await payload.update({ collection: 'xp-experiments', id: experiment.id, overrideAccess: true, context: { xpTransition: true },
      data: { status: 'running', phase: 1 } })
    let serial = 0
    const exposure = (unitId: string, hours: number, arm = 'control'): EventRow => ({
      type: 'exposure', experimentId: experiment.id, phase: 1, arm, unitId, unitType: 'visitor', ts: stamp(hours), dedupeKey: `active-${++serial}`,
    })
    const conversion = (unitId: string, hours: number): EventRow => ({
      type: 'conversion', eventName: 'signup', value: 1, unitId, unitType: 'visitor', ts: stamp(hours), dedupeKey: `active-${++serial}`,
    })
    await insertEvents(pooledExecutor(payload), [
      exposure('original', 9), exposure('original', 10 + 20 / 3600, 'variantA'), exposure('paused', 10),
      exposure('resumed', 35, 'variantA'), exposure('overnight', 26), exposure('after-end', 44 + 20 / 3600),
      conversion('original', 11), conversion('resumed', 45),
    ])
    expect(await runResults(payload, { experimentId: experiment.id, sweep: false })).toMatchObject({ ran: 1, failed: 0 })
    const { docs } = await payload.find({ collection: 'xp-results-snapshots', overrideAccess: true, where: { experiment: { equals: experiment.id } } })
    const snapshot = docs[0]!.snapshot as Snapshot
    expect(snapshot.window.to).toBe(stamp(44))
    expect(snapshot.exposures).toMatchObject({ excludedMultiArm: 0, perArm: { control: 1, variantA: 1 } })
    expect(snapshot.metrics[0]!.perArm.map(arm => arm.converters)).toEqual([1, 0])
  } finally { await harness.teardown() }
}, 60_000)
