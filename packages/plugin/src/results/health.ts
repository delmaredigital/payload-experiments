import type { Snapshot, SnapshotHealth } from '../types/snapshot.js'
import { inactiveIntervals } from '../schedule/activeTime.js'
import { DAY_MS } from '../schedule/roundTime.js'
import type { RoundTiming } from '../schedule/types.js'
import { scheduleWindowsCopy } from '../testSurface/copy/schedule.js'

const rapidAgeMs = 5_000
const minimumKnownPerArm = 30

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
