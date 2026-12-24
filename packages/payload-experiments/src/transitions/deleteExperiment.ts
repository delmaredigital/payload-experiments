import { safeError } from '../log.js'
import type { PayloadRequest, Where } from 'payload'
import { retireSlug } from '../db/slugs.js'
import { txExecutor } from '../db/executor.js'
import { assertReadCommitted } from '../db/adapter.js'
import { deleteExperimentSnapshots, serializeDelete } from '../db/delete.js'
import { deleteExperimentEvents } from '../db/events.js'
import { lockTransitionScope, sortLockKeys } from '../db/locks.js'
import { experimentId as canonicalExperimentId } from '../endpoints/routeId.js'
import { XpRefusal } from '../errors.js'
import { buildAndStoreManifest } from '../manifest/compile.js'
import { API_MESSAGES } from '../testSurface/copy/common.js'
import type { DocId } from '../types/contracts.js'
import { readExperiment } from './start.js'

/** Lock the entire bulk scope before any per-document hook can take state. */
export async function prepareBulkDelete(req: PayloadRequest, where: Where): Promise<void> {
  await serializeDelete(req, async () => {
    const exec = txExecutor(req)
    await assertReadCommitted(req)
    // §7.8 transition exception: hook read only discovers the lock set; delete still checks access.
    const { docs } = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: true,
      depth: 0, limit: 0, pagination: false, select: { id: true }, where })
    for (const experimentId of sortLockKeys(docs.map(doc => String(doc.id)))) {
      await lockTransitionScope(exec, { experimentId })
    }
  })
}

/** Payload deleteByID owns the request transaction; never commit inside hooks. */
export async function deleteExperiment(req: PayloadRequest, requestedId: DocId): Promise<void> {
  await serializeDelete(req, async state => {
    const exec = txExecutor(req)
    await assertReadCommitted(req)
    const experimentId = canonicalExperimentId(req, requestedId, 'payload')
    if (experimentId === undefined) throw new XpRefusal('not-found', 'Experiment not found', undefined, 404)
    await lockTransitionScope(exec, { experimentId })
    const current = await readExperiment(req, experimentId)
    if (current.status !== 'draft' && current.status !== 'archived') {
      throw new XpRefusal('invalid-status', API_MESSAGES.deleteInvalidStatus, undefined, 409)
    }
    try {
      const collection = 'xp-phases'
      // §7.8 transition exception: cascade while FK references still exist.
      const { docs } = await req.payload.find({ collection, req, overrideAccess: true, depth: 0, limit: 0,
        where: { experiment: { equals: experimentId } } })
      // deleteByID throws on a hook failure; bulk delete swallows per-doc errors.
      for (const doc of docs) {
        // §7.8: privileged plugin cascade shares the access-checked delete's req.
        await req.payload.delete({ collection, id: doc.id, req, overrideAccess: true })
      }
      await deleteExperimentSnapshots(exec, experimentId)
      await deleteExperimentEvents(exec, experimentId)
      state.retiredSlugs.add(current.slug)
      state.excludedIds.set(String(experimentId), experimentId)
      const decision = current.decision as { discardedAt?: string | null } | undefined
      if (current.status !== 'archived' || decision?.discardedAt) state.pruneFlagDefaultIds.set(String(experimentId), experimentId)
    } catch (error) {
      req.payload.logger.error({ experimentId, err: safeError(error) }, 'Experiment cascade failed; aborting delete')
      throw error
    }
  })
}

export async function deleteExperimentAfter(req: PayloadRequest): Promise<void> {
  await serializeDelete(req, async state => {
    for (const slug of state.retiredSlugs) await retireSlug(txExecutor(req), slug)
    state.retiredSlugs.clear()
    await buildAndStoreManifest(req, { excludeIds: [...state.excludedIds.values()], pruneFlagDefaultIds: [...state.pruneFlagDefaultIds.values()] })
  })
}
