import type { Snapshot, SnapshotHealth } from '../types/snapshot.js'
import type { Status } from '../types/contracts.js'
import { isCohortRule } from '../cohorts/rule.js'
import { inactiveIntervals } from '../schedule/activeTime.js'
import { DAY_MS, roundActiveSpec } from '../schedule/roundTime.js'
import type { RoundTiming } from '../schedule/types.js'
import { scheduleWindowsCopy } from '../testSurface/copy/schedule.js'
import { timestampMs, type Timestamp } from './aggregate.js'

const rapidAgeMs = 5_000
const minimumKnownPerArm = 30
const HOUR_MS = 60 * 60 * 1000

export function cohortNoExposures(round: RoundTiming & { startedAt: Timestamp; targeting?: readonly unknown[] },
  status: Status, now: Date, exposures: number): SnapshotHealth | undefined {
  if (status !== 'running' || exposures !== 0 || !round.targeting?.some(isCohortRule)) return undefined
  const from = new Date(timestampMs(round.startedAt))
  const elapsed = +now - +from
  if (elapsed < HOUR_MS) return undefined
  const inactive = inactiveIntervals(roundActiveSpec(round), round.pauses ?? [], { from, to: now })
  const inactiveMs = inactive.reduce((total, interval) => total + (+interval.to - +interval.from), 0)
  return elapsed - inactiveMs >= HOUR_MS ? { code: 'cohort-no-exposures' } : undefined
}

export function timeHealth({ schedule, pauses }: RoundTiming, range: { from: Date; to: Date }): SnapshotHealth[] {
  const health: SnapshotHealth[] = []
  if (pauses?.length) {
    const paused = inactiveIntervals({ tz: 'UTC', windows: [] }, pauses, range)
      .reduce((total, { from, to }) => total + (+to - +from), 0)
    if (paused > (+range.to - +range.from) / 4) health.push({ code: 'paused-share', pausedDays: paused / DAY_MS })
  }
  if (schedule?.windows.length) health.push({ code: 'schedule-population',
    summary: scheduleWindowsCopy(schedule.windows, schedule.timeZone, range.from) })
  return health
}

/** A diagnostic for a large difference in rapid activity, not an inference test.
 * Compare only arms with enough observations and age coverage. Ordinary
 * same-speed activity (including immediate pageviews) should not warn.
 */
export function rapidBrowserEvents(arms: ReadonlySet<string>, units: Iterable<{ arm: string; unitAgeMs?: number }>): boolean {
  const counts = new Map<string, { total: number; known: number; rapid: number }>()
  for (const { arm, unitAgeMs } of units) {
    if (!arms.has(arm)) continue
    const count = counts.get(arm) ?? { total: 0, known: 0, rapid: 0 }
    count.total++
    if (unitAgeMs !== undefined) {
      count.known++
      if (unitAgeMs <= rapidAgeMs) count.rapid++
    }
    counts.set(arm, count)
  }
  const usable = [...counts.values()].filter(count => count.known >= minimumKnownPerArm && 2 * count.known >= count.total)
  // A fast arm needs ≥25% rapid activity and a gap of ≥20 percentage points.
  // Compare counts directly so exact boundaries don't depend on rounding.
  return usable.some(high => 4 * high.rapid >= high.known && usable.some(low =>
    5 * (high.rapid * low.known - low.rapid * high.known) >= high.known * low.known))
}

const healthKey = (row: SnapshotHealth): string => JSON.stringify(row.code === 'placement-unchecked'
  ? [row.code, row.detail.collection ?? '', row.detail.id ?? '', row.detail.path ?? '']
  : [row.code, 'path' in row ? row.path : '', 'metricId' in row ? row.metricId : ''])

/** Refresh page health while retaining health produced by other checks. */
export function mergePageHealth(previous: readonly SnapshotHealth[], pages: readonly SnapshotHealth[]): SnapshotHealth[] {
  return [...new Map([...previous.filter(row => row.code === 'goal-in-some-versions' || row.code === 'placement-unchecked'), ...pages].map(row => [healthKey(row), row])).values()]
}
export function canonicalHealth(snapshot: Pick<Snapshot, 'health' | 'goalFairnessNotice'>, ignoreUncheckedPlacements = false): string {
  return JSON.stringify([snapshot.goalFairnessNotice ?? '', ...(snapshot.health ?? [])
    .filter(row => !ignoreUncheckedPlacements || row.code !== 'placement-unchecked').map(healthKey).sort()])
}
