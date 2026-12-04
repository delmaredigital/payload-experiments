import type { PayloadRequest } from 'payload'
import { OCCUPYING_STATUSES, type OccupancyRow } from '../db/occupancy.js'
import type { DocId } from '../types/contracts.js'

type StartReadQuery = Parameters<PayloadRequest['payload']['find']>[0] & { collection: 'xp-experiments' | 'xp-metrics' | 'xp-layers' }

export function findStartDocuments(req: PayloadRequest, query: StartReadQuery, system = false) {
  // §7.8: Start from trusted host code reads plugin readiness data without a manager actor.
  if (system) return req.payload.find({ ...query, req, overrideAccess: true })
  return req.payload.find({ ...query, req, overrideAccess: false })
}

export function readStartState(req: PayloadRequest, system = false) {
  // §7.8: system Start needs the effective flag defaults even without a manager actor.
  if (system) return req.payload.findGlobal({ slug: 'xp-state', req, overrideAccess: true, depth: 0 })
  return req.payload.findGlobal({ slug: 'xp-state', req, overrideAccess: false, depth: 0 })
}

/** Cache the peer rows in batched readiness, then test each draft's own range. */
export async function readStartPeers(req: PayloadRequest, where: { layer: { equals: DocId } } | { flagPoint: { equals: string } }, system: boolean) {
  const peers: Array<OccupancyRow & { layerSlices?: number[] | null }> = []
  for (let page = 1; ; page++) {
    const usage = await findStartDocuments(req, { collection: 'xp-experiments', depth: 0, limit: 100, page,
      where: { and: [where, { status: { in: OCCUPYING_STATUSES } }] } }, system)
    peers.push(...(usage.docs as Array<typeof peers[number] & { schedule?: { timeZone?: string | null } }>).map(doc =>
      ({ ...doc, scheduleTimeZone: doc.schedule?.timeZone })))
    if (!usage.hasNextPage) return peers
  }
}
