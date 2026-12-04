import type { Pool, PoolClient, QueryResult } from 'pg'
import type { Payload } from 'payload'
import { cohortMembershipQuery, type CohortLookupArgs } from './cohortMembership.js'
import { connectionError, raceDeadline, ResultsBudgetError } from './pgExecutor.js'

export const COHORT_LOOKUP_TIMEOUT_MS = 200

export async function lookupPooledCohorts(pool: Pool, schemaName: string | undefined, { keys, visitorId, userId }: CohortLookupArgs): Promise<Set<string>> {
  const deadline = Date.now() + COHORT_LOOKUP_TIMEOUT_MS
  if (keys.some(key => typeof key !== 'string' || key.length !== 16 || /[^0-9a-f]/.test(key))) {
    throw new Error('Invalid cohort key')
  }
  if (visitorId !== undefined && (typeof visitorId !== 'string' || !visitorId.length || /[^A-Za-z0-9_-]/.test(visitorId))) {
    throw new Error('Invalid cohort visitor id')
  }
  if (!keys.length || (!visitorId && !userId)) return new Set()

  const keyArray = `ARRAY[${keys.map(key => `'${key}'`).join(', ')}]`
  const visitor = visitorId === undefined ? 'NULL' : `'${visitorId}'`
  const user = userId === undefined ? 'NULL' : `convert_from(decode('${Buffer.from(userId, 'utf8').toString('hex')}', 'hex'), 'UTF8')`
  // A single simple Query runs both statements in an implicit transaction.
  // PostgreSQL restores SET LOCAL when that transaction ends, including on cancellation.
  const sql = `SET LOCAL statement_timeout = 150; ${cohortMembershipQuery({ schemaName }, keyArray, visitor, user)}`
  let client: PoolClient | undefined
  let releaseError: Error | undefined
  let finished = false
  try {
    return await raceDeadline(deadline, async () => {
      const acquired = await pool.connect()
      if (finished) {
        acquired.release()
        throw new ResultsBudgetError()
      }
      client = acquired
      if (Date.now() >= deadline) throw new ResultsBudgetError()

      // pg's query overload is typed as one result, but this simple Query
      // returns one result for each command.
      type LookupResult = QueryResult<{ cohort_key: string }>
      const results = await acquired.query<{ cohort_key: string }>(sql) as LookupResult | LookupResult[]
      const select = Array.isArray(results) ? results.at(-1) : undefined
      if (select?.command !== 'SELECT') throw new Error('Cohort lookup returned no SELECT result')
      return new Set(select.rows.map(row => row.cohort_key))
    })
  } catch (error) {
    releaseError = connectionError(error)
    throw error
  } finally {
    finished = true
    client?.release(releaseError)
  }
}

export function payloadCohortPool(payload: Payload): { pool: Pool; schemaName?: string } | undefined {
  // §0.5 cohorts: cohort lookup (design 2026-12-04 §8), using the adapter's pool directly.
  const db = payload.db as { pool?: Pool; schemaName?: string } | undefined
  return db?.pool ? { pool: db.pool, schemaName: db.schemaName } : undefined
}
