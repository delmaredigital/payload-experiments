import type { PayloadRequest } from 'payload'
import { routeId } from './routeId.js'

export async function handleTestVersion(req: PayloadRequest): Promise<Response> {
  const id = routeId(req)
  const headers = { 'Cache-Control': 'private, no-store' }
  const doc = id === undefined ? null : await req.payload.findByID({
    collection: 'xp-experiments', id, req, overrideAccess: false, depth: 0, disableErrors: true,
    select: { updatedAt: true, status: true, phase: true },
  })
  if (!doc) return Response.json({ errors: [{ code: 'not-found', message: 'Experiment not found' }] }, { status: 404, headers })
  return Response.json({ updatedAt: doc.updatedAt, status: doc.status, phase: doc.phase ?? 0 }, { headers })
}
