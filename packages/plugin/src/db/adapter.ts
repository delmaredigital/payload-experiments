import type { Payload, PayloadRequest } from 'payload'
import { XpNoTransactionError } from '../errors.js'
import type { Executor } from './executor.js'

const transitionIsolation = 'read committed'

/** Payload's initTransaction cannot pass options to the adapter. Like that
 * helper, publish the pending transaction on the request before awaiting it.
 */
export async function initTransitionTransaction(req: PayloadRequest): Promise<boolean> {
  if (req.transactionID != null) {
    await req.transactionID
    return false
  }
  const db = req.payload.db
  const pending = db.beginTransaction({ ...(db.transactionOptions || {}), isolationLevel: transitionIsolation }).then(id => {
    if (id == null) throw new XpNoTransactionError()
    req.transactionID = id
    return id
  })
  req.transactionID = pending
  try {
    await pending
    return true
  } catch (error) {
    if (req.transactionID === pending) delete req.transactionID
    throw error
  }
}

/** A borrowed transaction may already have taken its snapshot. Check the
 * effective isolation on that session before relying on a post-lock read.
 */
export async function assertReadCommitted(exec: Executor): Promise<void> {
  const { rows } = await exec.query<{ transaction_isolation: string }>('SHOW transaction_isolation')
  if (rows[0]?.transaction_isolation !== transitionIsolation) {
    throw new Error('Experiments requires READ COMMITTED isolation in the current transaction.')
  }
}

export function assertPostgresAdapter(payload: Payload): void {
  // @payloadcms/db-postgres/dist/index.js:133 declares this package marker.
  if (payload.db.packageName !== '@payloadcms/db-postgres') throw new Error('Experiments requires @payloadcms/db-postgres')
}

export async function probeTransactions(payload: Payload): Promise<void> {
  const id = await payload.db.beginTransaction()
  if (id == null) throw new Error('Experiments transactions are disabled')
  await payload.db.rollbackTransaction(id)
}
