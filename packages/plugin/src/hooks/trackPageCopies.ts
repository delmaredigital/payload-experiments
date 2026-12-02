import type { CollectionAfterChangeHook, RequestContext } from 'payload'
import type { DocId } from '../types/contracts.js'

declare module 'payload' {
  interface RequestContext {
    xpDuplicate?: { collection: string; created: DocId[] }
  }
}

export const trackPageCopies: CollectionAfterChangeHook = ({ collection, context, operation, doc }) => {
  const tracking: RequestContext['xpDuplicate'] = context.xpDuplicate
  if (operation === 'create' && tracking?.collection === collection.slug) {
    tracking.created.push(doc.id)
  }
  return doc
}
