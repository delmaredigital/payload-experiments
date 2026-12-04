import type { PayloadRequest } from 'payload'
import type { DocId } from '../types/contracts.js'

export function collectionIDType(req: PayloadRequest, collection: string) {
  return req.payload.collections?.[collection]?.customIDType ?? req.payload.db.defaultIDType
}

/** Use the stored spelling for PostgreSQL IDs before any lock or comparison. */
export function experimentId(req: PayloadRequest, value: unknown, source: 'route' | 'payload' | 'query' = 'route'): DocId | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const id = String(value)
  const customIDType = req.payload.collections?.['xp-experiments']?.customIDType
  const idType = collectionIDType(req, 'xp-experiments')
  if (idType !== 'number') {
    // The Postgres adapter reports a native UUID as text. Custom text IDs are opaque.
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
    if (source === 'query' && idType === 'text' && customIDType !== 'text' && !uuid.test(id)) return undefined
    return customIDType !== 'text' && uuid.test(id) ? id.toLowerCase() : id
  }
  // Native Payload deletes already use Number() for their ID lookup.
  if (source !== 'payload' && !/^\d+$/.test(id)) return undefined
  const number = Number(id)
  // Payload's Postgres serial ids are int4; larger values would reach SQL and fail with 22003.
  return Number.isInteger(number) && number >= -2_147_483_648 && number <= 2_147_483_647 ? number : undefined
}

export function routeId(req: PayloadRequest): DocId | undefined {
  return experimentId(req, req.routeParams?.id)
}
