import { resultsExecutor } from './snapshots.js'
import type { Payload } from 'payload'
import { raceDeadline, ResultsBudgetError, txExecutor, type Executor } from './executor.js'
import { currentTxid, txidStatus } from './txid.js'
import { XpRefusal } from '../errors.js'

export async function inCohortTransaction<T>(payload: Payload, deadline: number, work: (exec: Executor) => Promise<T>): Promise<T> {
  let abandoned = false
  const begin = async () => {
    const db = payload.db
    const id = await db.beginTransaction({ ...db.transactionOptions, isolationLevel: 'read committed' })
    if (id == null) throw new Error('Experiments: cohort writes require a transaction')
    if (abandoned) await payload.db.rollbackTransaction(id)
    return id
  }
  let transactionID: Awaited<ReturnType<typeof begin>>
  try { transactionID = await raceDeadline(deadline, begin) }
  catch (error) { abandoned = true; throw error }
  const exec = txExecutor({ payload, transactionID })
  let xid: string
  let result: T
  try {
    result = await raceDeadline(deadline, () => work(exec))
    xid = await raceDeadline(deadline, () => currentTxid(exec))
    if (Date.now() >= deadline) {
      throw new ResultsBudgetError()
    }
  } catch (error) {
    const rollback = payload.db.rollbackTransaction(transactionID)
    // Observe a late rollback without allowing it to block the remaining cron work.
    void rollback.catch(() => undefined)
    if (Date.now() < deadline) await raceDeadline(deadline, () => rollback).catch(() => undefined)
    throw error
  }
  // No rollback once commit has started. If it settles late, the next attempt
  // rechecks the registry under the key lock before using or refreshing it.
  const commit = payload.db.commitTransaction(transactionID)
  void commit.catch(() => undefined)
  await raceDeadline(deadline, () => commit)
  if (await txidStatus(resultsExecutor(payload, () => deadline - Date.now()), xid) !== 'committed') {
    throw new XpRefusal('commit-unverified', 'The cohort build commit could not be verified.', undefined, 500)
  }
  return result
}
