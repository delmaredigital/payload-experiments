import { APIError, type Payload, type PayloadRequest } from 'payload'
import { XpNoTransactionError } from '../errors.js'
import { API_MESSAGES } from '../testSurface/copy/common.js'
import { raceDeadline, ResultsBudgetError, transactionSession, txExecutor, type Executor } from './executor.js'

const transitionIsolation = 'read committed'
const isolationMessage = 'Experiments requires PostgreSQL READ COMMITTED so it can see changes committed while waiting for locks. Set the Postgres adapter\'s transactionOptions.isolationLevel to "read committed" or remove the override.'
const checkedSessions = new WeakMap<object, Promise<void>>()

export class XpTransactionIsolationError extends APIError {
  constructor() { super(API_MESSAGES.transactionIsolation, 500, null, true) }
}

/** Payload's initTransaction cannot pass options to the adapter. Like that
 * helper, publish the pending transaction on the request before awaiting it.
 */
export async function initTransitionTransaction(req: PayloadRequest, deadline?: number): Promise<boolean> {
  if (req.transactionID != null) {
    await req.transactionID
    return false
  }
  if (deadline !== undefined && Date.now() >= deadline) throw new ResultsBudgetError()
  const db = req.payload.db
  const pending = db.beginTransaction({ ...(db.transactionOptions || {}), isolationLevel: transitionIsolation }).then(async id => {
    if (id == null) throw new XpNoTransactionError()
    // Acquisition can finish after the results deadline. Return the connection
    // without exposing the transaction or letting any transition writes start.
    if (deadline !== undefined && Date.now() >= deadline) {
      await db.rollbackTransaction(id)
      throw new ResultsBudgetError()
    }
    const session = db.sessions?.[id]
    if (session) checkedSessions.set(session, Promise.resolve())
    req.transactionID = id
    return id
  })
  req.transactionID = pending
  try {
    await (deadline === undefined ? pending : raceDeadline(deadline, () => pending))
    return true
  } catch (error) {
    if (req.transactionID === pending) delete req.transactionID
    // If the timer won before attaching to the already-started acquisition,
    // the late acquisition still rolls back independently.
    if (deadline !== undefined) void pending.catch(() => {})
    throw error
  }
}

/** A borrowed transaction may already have taken its snapshot. Check the
 * effective isolation on that session before relying on a post-lock read.
 */
async function isReadCommitted(exec: Executor): Promise<boolean> {
  const { rows } = await exec.query<{ transaction_isolation: string }>('SHOW transaction_isolation')
  const level = rows[0]?.transaction_isolation
  // PostgreSQL implements READ UNCOMMITTED as READ COMMITTED (docs §13.2).
  return level === transitionIsolation || level === 'read uncommitted'
}

export async function assertReadCommitted(req: PayloadRequest): Promise<void> {
  const transaction = { payload: req.payload, transactionID: await req.transactionID }
  // The adapter resolves the ID to a unique session object until commit or
  // rollback. Cache the pending check so concurrent hooks share the same query.
  const session = await transactionSession(transaction)
  let checked = checkedSessions.get(session)
  if (!checked) {
    checked = isReadCommitted(txExecutor(transaction)).then(valid => {
      if (!valid) {
        try {
          console.error('Experiments requires PostgreSQL READ COMMITTED so it can see changes committed while waiting for locks. Set the Postgres adapter\'s transactionOptions.isolationLevel to "read committed" or remove the override.')
        } catch { /* Preserve the isolation error if logging fails. */ }
        throw new XpTransactionIsolationError()
      }
    })
    checkedSessions.set(session, checked)
  }
  await checked
}

export function assertPostgresAdapter(payload: Payload): void {
  // @payloadcms/db-postgres/dist/index.js:133 declares this package marker.
  if (payload.db.packageName !== '@payloadcms/db-postgres') throw new Error('Experiments requires @payloadcms/db-postgres')
}

export function usesRelationalBlocks(payload: Payload): boolean {
  return payload.db.blocksAsJSON !== true
}

export async function probeTransactions(payload: Payload): Promise<void> {
  const id = await payload.db.beginTransaction()
  if (id == null) throw new Error('Experiments transactions are disabled')
  try {
    if (!await isReadCommitted(txExecutor({ payload, transactionID: id }))) throw new Error(isolationMessage)
  } finally {
    await payload.db.rollbackTransaction(id)
  }
}
