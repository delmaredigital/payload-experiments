import type { Payload, PayloadRequest } from 'payload'
import { createLocalReq } from '../payloadCompat.js'
import { experimentId } from '../endpoints/routeId.js'
import { XpRefusal, XpStartTransactionOpen } from '../errors.js'
import { xpOptionsFromReq } from '../options/fromReq.js'
import { start } from '../transitions/start.js'
import { findStartDocuments } from '../transitions/startReads.js'
import type { DocId } from '../types/contracts.js'
import type { StartExperimentFirstStartDetail, StartExperimentResult } from '../types/endpoints.js'

/** Start a test from trusted host code. Call this after your own transaction commits.
 * Pass the caller's Payload request if available so an open transaction can be refused.
 * Without it, Start can hang waiting for a lock your transaction already holds.
 * If a thrown error has code `commit-unverified`, read the test's status before retrying.
 * Start may have committed even though it could not verify the commit.
 */
export async function startExperiment(payload: Payload, { experiment, req, onlyIfNeverStarted }: {
  experiment: { id: DocId } | { slug: string }
  /** Pass the caller's request, if available, to detect an open transaction. */
  req?: Pick<PayloadRequest, 'transactionID'>
  /** Require a draft with no prior round. By default, a stopped test can start a new round. */
  onlyIfNeverStarted?: boolean
}): Promise<StartExperimentResult> {
  try {
    if (req?.transactionID != null) throw new XpStartTransactionOpen()
    const systemReq = await createLocalReq({}, payload)
    const options = xpOptionsFromReq(systemReq)
    const id = 'id' in experiment ? experimentId(systemReq, experiment.id)
      : (await findStartDocuments(systemReq, { collection: 'xp-experiments', depth: 0, limit: 1,
        where: { slug: { equals: experiment.slug } } }, true)).docs[0]?.id
    if (id === undefined) return { status: 'not-found' }

    const { doc, revision, detail } = await start(systemReq, { experimentId: id, options, system: true, onlyIfNeverStarted })
    return { status: 'started', phase: doc.phase, revision, warnings: detail ?? [] }
  } catch (error) {
    if (error instanceof XpStartTransactionOpen) return { status: 'refused', code: 'transaction-open', message: error.message }
    if (!(error instanceof XpRefusal) || error.status === 500 || error.code === 'commit-unverified') throw error
    if (error.code === 'not-found') return { status: 'not-found' }
    const { code, message, detail } = error
    if (code === 'first-start-only') {
      return { status: 'refused', code, message, detail: detail as StartExperimentFirstStartDetail }
    }
    return { status: 'refused', code, message, ...(detail === undefined ? {} : { detail }) }
  }
}
