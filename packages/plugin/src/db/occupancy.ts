import { XpRefusal } from '../errors.js'
import { rangesOverlap, type Claim } from '../schedule/ranges.js'
import { occupiedInRangeCopy } from '../testSurface/copy/readiness.js'
import type { DocId } from '../types/contracts.js'
import type { OccupiedInRangeDetail } from '../types/endpoints.js'
import type { Executor } from './executor.js'
import { COLUMNS, TABLES } from './names.js'
import { qualifiedTable, quoteIdentifier as q } from './sql.js'

export interface OccupancyRow {
  id: DocId
  name: string
  status?: string
  claimFrom?: string | Date | null
  claimTo?: string | Date | null
  startedAt?: string | Date | null
  scheduleTimeZone?: string | null
}

export const OCCUPYING_STATUSES = ['running', 'paused', 'decided']

/** Older live rows have no claim bounds. A standing winner has no scheduled end. */
export function storedClaim(row: Omit<OccupancyRow, 'id' | 'name'>): Claim {
  return {
    from: new Date(row.claimFrom ?? row.startedAt ?? 0),
    to: row.claimTo == null || row.status === 'decided' || row.status === 'archived' ? null : new Date(row.claimTo),
  }
}

export function overlapsClaim(row: Omit<OccupancyRow, 'id' | 'name'>, claim: Claim): boolean {
  return rangesOverlap(storedClaim(row), claim)
}

export function occupancyDetail(row: OccupancyRow, place: NonNullable<OccupiedInRangeDetail['place']>): OccupiedInRangeDetail {
  const { from, to } = storedClaim(row)
  return { otherTestId: row.id, otherTestName: row.name, from: from.toISOString(), to: to?.toISOString() ?? null, place,
    ...(row.scheduleTimeZone ? { timeZone: row.scheduleTimeZone } : {}) }
}

export function refuseOccupancy(row: OccupancyRow, place: NonNullable<OccupiedInRangeDetail['place']>): never {
  const detail = occupancyDetail(row, place)
  throw new XpRefusal('occupied-in-range', occupiedInRangeCopy(detail, place), detail, 409)
}

/** Only called on the transition executor after taking the flag point lock. */
export async function flagPointClaims(exec: Executor, flagPoint: string): Promise<OccupancyRow[]> {
  const c = COLUMNS.experiments
  const { rows } = await exec.query<OccupancyRow>(
    `SELECT ${q(c.id)} AS "id", ${q(c.name)} AS "name", ${q(c.status)} AS "status",
      ${q(c.startedAt)} AS "startedAt", ${q(c.claimFrom)} AS "claimFrom", ${q(c.claimTo)} AS "claimTo", ${q(c.scheduleTimeZone)} AS "scheduleTimeZone"
      FROM ${qualifiedTable(exec, TABLES.experiments)}
      WHERE ${q(c.flagPoint)} = $1 AND ${q(c.status)} IN ('running', 'paused', 'decided') ORDER BY ${q(c.id)}`, [flagPoint],
  )
  return rows
}
