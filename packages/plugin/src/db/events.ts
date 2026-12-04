import { createHash } from 'node:crypto'
import { exposureDimensions } from '../events/dimensions.js'
import type { DocId, UnitType } from '../types/contracts.js'
import type { Executor } from './executor.js'
import { COLUMNS, TABLES } from './names.js'
import { qualifiedTable, quoteIdentifier } from './sql.js'

/** Delete cascade: caller holds the experiment lock in the delete transaction. */
export async function deleteExperimentEvents(exec: Executor, experimentId: DocId): Promise<void> {
  await exec.query(`DELETE FROM ${qualifiedTable(exec, TABLES.events)} WHERE ${quoteIdentifier(COLUMNS.events.experimentId)} = $1`, [experimentId])
}

export interface EventRow {
  type: 'exposure' | 'conversion' | 'arm-mismatch'
  experimentId?: DocId
  phase?: number
  arm?: string
  unitId: string
  unitType: UnitType
  userId?: string
  eventName?: string
  value?: number
  ts: string
  dimensions?: Record<string, string | number | boolean> | null
  attributes?: Record<string, unknown>
  dedupeKey: string
}

const quote = quoteIdentifier
const c = COLUMNS.events

/** A scheduled round can be canceled only before any exposure was recorded. */
export async function hasPhaseExposures(exec: Executor, experimentId: DocId, phase: number): Promise<boolean> {
  const { rows } = await exec.query(`SELECT 1 FROM ${qualifiedTable(exec, TABLES.events)}
    WHERE ${quote(c.experimentId)} = $1 AND ${quote(c.phase)} = $2 AND ${quote(c.type)} = 'exposure' LIMIT 1`, [experimentId, phase])
  return rows.length > 0
}

function foreignKeyViolation(error: unknown): boolean {
  const seen = new Set<unknown>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    const failure = error as { code?: string; cause?: unknown }
    if (failure.code === '23503') return true
    error = failure.cause
  }
  return false
}

/** Dimensions are optional: malformed host values (including custom toJSON or
 * cyclic objects from JavaScript callers) must not abort any row in the batch. */
function serialiseDimensions(row: EventRow): string | null {
  if (row.type !== 'exposure' || !row.dimensions) return null
  try {
    const dimensions = exposureDimensions(row.dimensions, Object.keys(row.dimensions))
    return dimensions ? JSON.stringify(dimensions) : null
  } catch { return null }
}

function hasFiniteValue(value: number | undefined, log: (message: string) => void): boolean {
  if (value === undefined || Number.isFinite(value)) return true
  log('Experiments: dropped event with non-finite value')
  return false
}

type ServerConversion = Pick<EventRow, 'unitId' | 'unitType' | 'userId' | 'ts'> & {
  eventName: string
  value: number
  idempotencyKey: string
}

/** A retained legacy row suppresses retries for its event name. The scoped key's
 * unique index handles concurrent writes after the old writers have been drained. */
export async function insertServerConversion(exec: Executor, event: ServerConversion, log: (message: string) => void): Promise<void> {
  if (!hasFiniteValue(event.value, log)) return
  const table = qualifiedTable(exec, TABLES.events)
  const digest = createHash('sha256').update(JSON.stringify([event.eventName, event.idempotencyKey])).digest('hex')
  await exec.query(`INSERT INTO ${table} (${[c.type, c.unitId, c.unitType, c.userId, c.eventName, c.value, c.ts,
    c.dedupeKey, c.createdAt, c.updatedAt].map(quote).join(', ')})
    SELECT 'conversion', $1, $2, $3, $4, $5, $6, $7, now(), now()
    WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE ${quote(c.dedupeKey)} = $8 AND ${quote(c.eventName)} = $4)
    ON CONFLICT (${quote(c.dedupeKey)}) DO NOTHING`, [event.unitId, event.unitType, event.userId ?? null, event.eventName,
    event.value, event.ts, `conversion:s2:${digest}`, `conversion:s:${event.idempotencyKey}`])
}

/** Pooled/autocommit executor required: an FK failure must not poison a caller's transaction. */
export async function insertEvents(exec: Executor, rows: EventRow[], log: (message: string) => void = console.error): Promise<number> {
  const valid = rows.filter(row => hasFiniteValue(row.value, log))
  if (!valid.length) return 0
  const table = qualifiedTable(exec, TABLES.events)
  async function insert(batch: EventRow[]): Promise<number> {
    const params: unknown[] = []
    const values = batch.map(row => {
      const fields = [row.type, row.experimentId ?? null, row.phase ?? null, row.arm ?? null, row.unitId, row.unitType,
        row.userId ?? null, row.eventName ?? null, row.value ?? null, row.ts,
        serialiseDimensions(row),
        row.attributes === undefined ? null : JSON.stringify(row.attributes), row.dedupeKey]
      return `(${fields.map(value => { params.push(value); return `$${params.length}` }).join(', ')}, now(), now())`
    })
    const result = await exec.query(`INSERT INTO ${table} (${[c.type, c.experimentId, c.phase, c.arm, c.unitId, c.unitType,
      c.userId, c.eventName, c.value, c.ts, c.dimensions, c.attributes, c.dedupeKey, c.createdAt, c.updatedAt].map(quote).join(', ')}) VALUES ${values.join(', ')} ON CONFLICT (${quote(c.dedupeKey)}) DO NOTHING RETURNING ${quote(c.id)}`, params)
    return result.rows.length
  }
  try { return await insert(valid) } catch (error) {
    if (!foreignKeyViolation(error)) throw error
    // The failed statement is atomic. Retry separately to retain unaffected rows.
    let count = 0
    for (const row of valid) {
      try { count += await insert([row]) } catch (error) {
        if (!foreignKeyViolation(error)) throw error
        log('Experiments: dropped event after concurrent experiment deletion')
      }
    }
    return count
  }
}
