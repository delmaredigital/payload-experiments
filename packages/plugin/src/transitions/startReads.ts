import type { PayloadRequest } from 'payload'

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
