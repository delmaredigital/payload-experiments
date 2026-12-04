import type { PayloadRequest } from 'payload'
import type { BlockPlacement } from './placements.js'
import { findStartDocuments } from './startReads.js'

/** Read names for preflight and Start's locked rescan. */
export async function nestedPlacementNames(req: PayloadRequest, placements: readonly BlockPlacement[], system = false): Promise<Map<string, string>> {
  const slugs = [...new Set(placements.flatMap(p => (p.nestedTests ?? []).flatMap(pair => [pair.outer, pair.inner])))]
  if (!slugs.length) return new Map()
  const found = await findStartDocuments(req, { collection: 'xp-experiments', depth: 0, pagination: false, where: { slug: { in: slugs } } }, system)
  return new Map(found.docs.map(doc => [String(doc.slug), String(doc.name)]))
}
export const nameNestedPlacements = (placements: readonly BlockPlacement[], names: ReadonlyMap<string, string>): BlockPlacement[] =>
  placements.map(p => ({ ...p, nestedTests: p.nestedTests?.map(pair => ({ ...pair, outer: names.get(pair.outer) ?? pair.outer, inner: names.get(pair.inner) ?? pair.inner })) }))
