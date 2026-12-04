import { inactiveIntervals } from '../schedule/activeTime.js'
import type { ActiveSpec, RoundTiming } from '../schedule/types.js'
import { COLUMNS } from './names.js'
import { quoteIdentifier as q } from './sql.js'

/** Shared with T6 cohort membership; one rule for inactive instants.
 * Append bound arrays to the caller's params. The optional alias names the event row.
 */
export function inactiveTimeFilter(spec: ActiveSpec, pauses: NonNullable<RoundTiming['pauses']>, range: { from: Date; to: Date }, params: unknown[], alias?: string): string {
  const intervals = inactiveIntervals(spec, pauses, range)
  if (intervals.length === 0) return 'TRUE'
  const starts = params.push(intervals.map(interval => interval.from.toISOString()))
  const ends = params.push(intervals.map(interval => interval.to.toISOString()))
  const ts = `${alias === undefined ? '' : `${q(alias)}.`}${q(COLUMNS.events.ts)}`
  return `NOT EXISTS (SELECT 1 FROM unnest($${starts}::timestamptz[], $${ends}::timestamptz[]) inactive(from_ts, to_ts) WHERE ${ts} >= inactive.from_ts AND ${ts} < inactive.to_ts)`
}
