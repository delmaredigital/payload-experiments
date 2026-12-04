import { sql } from '@payloadcms/db-postgres/drizzle'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { XpNoTransactionError } from '../errors.js'
import { normalise, scanParameters } from './pgExecutor.js'
import type { Executor } from './pgExecutor.js'
import { ResultsBudgetError } from './pgExecutor.js'

export type { Executor } from './pgExecutor.js'
export { pgPoolExecutor, ownConnection, withStatementTimeout, raceDeadline, ResultsBudgetError, RESULTS_TIMEOUT_MARGIN_MS } from './pgExecutor.js'

/** Bound statements in an owned results transition without racing a write or commit. */
export async function setTransitionTimeout(exec: Executor, deadline: number): Promise<void> {
  const remaining = Math.floor(deadline - Date.now())
  if (remaining <= 0) throw new ResultsBudgetError()
  await exec.query("SELECT set_config('statement_timeout', $1, true)", [String(remaining)])
}

type Database = { execute(query: ReturnType<typeof sql.raw>): Promise<unknown> }
type PostgresDatabase = Pick<PostgresAdapter, 'schemaName' | 'drizzle' | 'sessions'>

/** Convert code-only $n placeholders to sql.raw chunks and sql.param values.
 * Repeated/out-of-order placeholders rebind; arrays are always one parameter.
 */
function bind(text: string, params: unknown[]) {
  const chunks: ReturnType<typeof sql.raw>[] = []
  let start = 0
  for (const position of scanParameters(text, params)) {
    chunks.push(sql.raw(text.slice(start, position.start)), sql`${sql.param(params[position.index])}`)
    start = position.end
  }
  chunks.push(sql.raw(text.slice(start)))
  return sql.join(chunks, sql.raw(''))
}

type TransactionRequest = Pick<PayloadRequest, 'payload' | 'transactionID'>

export async function transactionSession(req: TransactionRequest): Promise<NonNullable<Payload['db']['sessions']>[string]> {
  const id = await req.transactionID
  const session = id == null ? undefined : req.payload.db.sessions?.[id]
  if (!session) throw new XpNoTransactionError()
  return session
}

export function txExecutor(req: TransactionRequest): Executor & { schemaName?: string } {
  const db = req.payload.db as PostgresDatabase
  return {
    schemaName: db.schemaName,
    async query<R>(text: string, params: unknown[] = []) {
      const session = await transactionSession(req)
      return normalise<R>(await (session.db as Database).execute(bind(text, params)))
    },
  }
}

export function pooledExecutor(payload: Payload): Executor & { schemaName?: string } {
  const db = payload.db as PostgresDatabase
  return {
    schemaName: db.schemaName,
    async query<R>(text: string, params: unknown[] = []) {
      return normalise<R>(await (db.drizzle as Database).execute(bind(text, params)))
    },
  }
}
