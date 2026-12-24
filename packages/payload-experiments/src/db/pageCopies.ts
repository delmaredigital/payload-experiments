import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import type { DocId } from '../types/contracts.js'

/** Read only the tracked IDs. Omitting req puts this adapter read on the pool,
 * so a row visible here survived the copy transaction. */
export async function committedPageCopyIds(payload: Payload, collection: string, created: DocId[]): Promise<DocId[]> {
  const ids = [...new Set(created)]
  if (!ids.length) return []
  const adapter = payload.db as typeof payload.db & Pick<PostgresAdapter, 'primaryDrizzle'>
  // The original transaction may have died before the adapter marked its write.
  // Always check the primary so replica lag can't hide a committed draft.
  const primary = adapter.primaryDrizzle ? { ...adapter, drizzle: adapter.primaryDrizzle } : adapter
  const { docs } = await primary.find<{ id: DocId }>({
    collection, where: { id: { in: ids } }, select: { id: true }, sort: 'id', limit: ids.length, pagination: false,
    // The adapter has no access layer. Only IDs from this write are checked here.
    overrideAccess: false,
  } as Parameters<typeof primary.find>[0])
  return docs.map(doc => doc.id)
}
