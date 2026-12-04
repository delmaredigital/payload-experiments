import type { DocId } from '../types/contracts.js'
import { timestampMs, type Timestamp } from '../results/aggregate.js'
import type { Executor } from './executor.js'
import { COLUMNS, TABLES } from './names.js'
import { USER_BROWSER_CONVERSION_PREFIX } from '../constants.js'
import { qualifiedTable, quoteIdentifier as q } from './sql.js'
import type { RoundTiming } from '../schedule/types.js'
import { roundActiveSpec } from '../schedule/roundTime.js'
import { inactiveTimeFilter } from './cohorts.js'

const c = COLUMNS.events
const batchSize = 10_000
const iso = (ts: Timestamp): string => new Date(timestampMs(ts)).toISOString()
// round()::bigint keeps exact milliseconds on servers where extract() returns a float (PG ≤ 13).
const epochMs = `round(extract(epoch from ${q(c.ts)}) * 1000)::bigint`
const signedAge = `${q(c.attributes)}->'_xp'->'unitAgeMs' AS "unitAgeMs"`

export interface PhaseExposureRow { unitId: string; arm: string; ts: number; unitAgeMs?: number }
export interface RolloutExposureRow { unitId: string; phase: number; ts: number }
export interface MetricEventRow { unitId: string; userId: string | null; value: number; ts: number; unitAgeMs?: number }
export interface IdentityRow { anonymousId: string; userId: string; verifiedAt: number | null; ownedAt: number | null }
type PhaseQuery = { experimentId: DocId; phase: number; endedAt?: Timestamp; startedAt?: Timestamp } & RoundTiming

function knownAge(unitAgeMs: unknown): { unitAgeMs?: number } {
  // A reissued legacy ID counts as known and older than the rapid activity window.
  if (unitAgeMs === 'legacy') return { unitAgeMs: Infinity }
  return typeof unitAgeMs === 'number' && Number.isSafeInteger(unitAgeMs) && unitAgeMs >= 0 ? { unitAgeMs } : {}
}

function phaseFilter({ experimentId, phase, endedAt, startedAt, schedule, pauses }: PhaseQuery, type: 'exposure' | 'arm-mismatch') {
  const params: unknown[] = [experimentId, phase, type]
  let text = `${q(c.experimentId)} = $1 AND ${q(c.phase)} = $2 AND ${q(c.type)} = $3`
  if (endedAt !== undefined) {
    params.push(iso(endedAt))
    text += ` AND ${q(c.ts)} < $4`
  }
  if (startedAt !== undefined) text += ` AND ${q(c.ts)} >= $${params.push(iso(startedAt))}`
  if ((schedule || pauses?.length) && startedAt !== undefined && endedAt !== undefined) {
    text += ` AND ${inactiveTimeFilter(roundActiveSpec({ schedule }), pauses ?? [], {
      from: new Date(timestampMs(startedAt)), to: new Date(timestampMs(endedAt)),
    }, params)}`
  }
  return { text, params }
}

/** All phase exposures, including multi-arm rows for firstExposures to exclude. */
export async function phaseExposureRows(exec: Executor, opts: PhaseQuery): Promise<PhaseExposureRow[]> {
  const filter = phaseFilter(opts, 'exposure')
  const { rows } = await exec.query<PhaseExposureRow>(`SELECT ${q(c.unitId)} AS "unitId", ${q(c.arm)} AS "arm", ${epochMs} AS "ts", ${signedAge} FROM ${qualifiedTable(exec, TABLES.events)} WHERE ${filter.text} ORDER BY ${q(c.ts)}, ${q(c.unitId)}`, filter.params)
  return rows.map(row => ({ unitId: row.unitId, arm: row.arm, ts: Number(row.ts), ...knownAge(row.unitAgeMs) }))
}

/** Diagnostic distinct units only; this never contributes to multi-arm exclusion. */
export async function armMismatchCount(exec: Executor, opts: PhaseQuery): Promise<number> {
  const filter = phaseFilter(opts, 'arm-mismatch')
  const { rows } = await exec.query<{ unitCount: number }>(`SELECT count(DISTINCT ${q(c.unitId)}) AS "unitCount" FROM ${qualifiedTable(exec, TABLES.events)} WHERE ${filter.text}`, filter.params)
  return Number(rows[0]!.unitCount)
}

/** All phases are required to identify first-ever exposure for rollout X1. */
export async function rolloutExposureRows(exec: Executor, { experimentId, respectPhaseEnds = false, now }: { experimentId: DocId; respectPhaseEnds?: boolean; now?: Date }): Promise<RolloutExposureRow[]> {
  const p = COLUMNS.phases
  const phases = qualifiedTable(exec, TABLES.phases)
  const params: unknown[] = [experimentId, 'exposure']
  let cutoff = respectPhaseEnds ? ` AND NOT EXISTS (SELECT 1 FROM ${phases} p WHERE p.${q(p.experimentId)} = event.${q(c.experimentId)} AND p.${q(p.phase)} = event.${q(c.phase)} AND (p.${q(p.endedAt)} <= event.${q(c.ts)} OR p.${q(p.startedAt)} > event.${q(c.ts)}))` : ''
  if (now) {
    cutoff += ` AND ${q(c.ts)} < $${params.push(iso(now))}`
    const timed = await exec.query<RoundTiming & { phase: number; startedAt: Timestamp; endedAt: Timestamp | null }>(`SELECT ${q(p.phase)} AS "phase", ${q(p.startedAt)} AS "startedAt", ${q(p.endedAt)} AS "endedAt", ${q(p.schedule)} AS "schedule", ${q(p.pauses)} AS "pauses" FROM ${phases} WHERE ${q(p.experimentId)} = $1 AND (${q(p.schedule)} IS NOT NULL OR ${q(p.pauses)} <> '[]'::jsonb)`, [experimentId])
    for (const record of timed.rows) {
      const phaseParam = params.push(record.phase)
      const filter = inactiveTimeFilter(roundActiveSpec(record), record.pauses ?? [], {
        from: new Date(timestampMs(record.startedAt)), to: new Date(Math.min(+now, record.endedAt == null ? Infinity : timestampMs(record.endedAt))),
      }, params, 'event')
      cutoff += ` AND (event.${q(c.phase)} <> $${phaseParam} OR ${filter})`
    }
  }
  const { rows } = await exec.query<RolloutExposureRow>(`SELECT ${q(c.unitId)} AS "unitId", ${q(c.phase)} AS "phase", ${epochMs} AS "ts" FROM ${qualifiedTable(exec, TABLES.events)}${respectPhaseEnds || now ? ' event' : ''} WHERE ${q(c.experimentId)} = $1 AND ${q(c.type)} = $2${cutoff} ORDER BY ${q(c.ts)}, ${q(c.unitId)}, ${q(c.phase)}`, params)
  return rows.map(row => ({ unitId: row.unitId, phase: Number(row.phase), ts: Number(row.ts) }))
}

/** events:<name> conversion rows in [from, to). Choose unitIds for stored unit_id,
 * or userIds for stored user_id (user units and visitor identity credit). Each distinct
 * ID occurs in one ANY array of at most 10,000, so batching cannot duplicate rows.
 */
export async function metricEventRows(exec: Executor, { eventName, unitIds, userIds, from, to, readAge = false, forVisitors = false }: {
  eventName: string; unitIds?: readonly string[]; userIds?: readonly string[]; from: Timestamp; to: Timestamp; readAge?: boolean; forVisitors?: boolean
}): Promise<MetricEventRow[]> {
  if (unitIds !== undefined && userIds !== undefined) throw new RangeError('Choose unitIds or userIds')
  const params: unknown[] = ['conversion', eventName, iso(from), iso(to)]
  // A browser conversion without a visitor cookie cannot count for a visitor,
  // even through the separate linked-user lookup.
  const visitorFilter = forVisitors ? ` AND ${q(c.dedupeKey)} NOT LIKE '${USER_BROWSER_CONVERSION_PREFIX}%'` : ''
  const text = `SELECT ${q(c.unitId)} AS "unitId", ${q(c.userId)} AS "userId", ${q(c.value)} AS "value", ${epochMs} AS "ts"${readAge ? `, ${signedAge}` : ''} FROM ${qualifiedTable(exec, TABLES.events)} WHERE ${q(c.type)} = $1 AND ${q(c.eventName)} = $2 AND ${q(c.ts)} >= $3 AND ${q(c.ts)} < $4${visitorFilter}`
  const filterIds = userIds ?? unitIds
  const column = userIds === undefined ? c.unitId : c.userId
  const ids = filterIds === undefined ? undefined : [...new Set(filterIds)]
  const rows: MetricEventRow[] = []
  for (let offset = 0; ids === undefined || offset < ids.length; offset += batchSize) {
    const result = await exec.query<MetricEventRow>(`${text}${ids === undefined ? '' : ` AND ${q(column)} = ANY($5::text[])`} ORDER BY ${q(c.ts)}, ${q(c.unitId)}`, ids === undefined ? params : [...params, ids.slice(offset, offset + batchSize)])
    for (const row of result.rows) {
      rows.push({ unitId: row.unitId, userId: row.userId == null ? null : String(row.userId), value: Number(row.value), ts: Number(row.ts), ...knownAge(row.unitAgeMs) })
    }
    if (ids === undefined) break
  }
  return rows
}

/** Linked visitors for creditUserEvents; disjoint ANY batches of ≤ 10,000 IDs. */
export async function identityRows(exec: Executor, { anonymousIds }: { anonymousIds: readonly string[] }): Promise<IdentityRow[]> {
  const ids = [...new Set(anonymousIds)]
  const i = COLUMNS.identities
  const rows: IdentityRow[] = []
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    // Ownership is global to the user, including browsers outside these exposure batches.
    const table = qualifiedTable(exec, TABLES.identities)
    const result = await exec.query<IdentityRow>(`SELECT link.${q(i.anonymousId)} AS "anonymousId", link.${q(i.userId)} AS "userId", round(extract(epoch from link.${q(i.verifiedAt)}) * 1000)::bigint AS "verifiedAt", (SELECT round(extract(epoch from min(owner.${q(i.verifiedAt)})) * 1000)::bigint FROM ${table} owner WHERE owner.${q(i.userId)} = link.${q(i.userId)}) AS "ownedAt" FROM ${table} link WHERE link.${q(i.anonymousId)} = ANY($1::text[]) ORDER BY link.${q(i.anonymousId)}`, [ids.slice(offset, offset + batchSize)])
    rows.push(...result.rows.map(row => ({ anonymousId: row.anonymousId, userId: String(row.userId), verifiedAt: row.verifiedAt == null ? null : Number(row.verifiedAt), ownedAt: row.ownedAt == null ? null : Number(row.ownedAt) })))
  }
  return rows
}
