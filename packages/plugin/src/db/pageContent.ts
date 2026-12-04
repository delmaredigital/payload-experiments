import type { PayloadRequest } from 'payload'
import { pagePublicationStatus, publicationLocale, usesLocalizedPublication } from '../blocks/placementPublication.js'
import type { DocId } from '../types/contracts.js'

/** §7.8: version-identical compares published content raw (ids stripped). */
export async function pageVersionContent(req: PayloadRequest, collection: string, id: DocId) {
  return req.payload.db.findOne<Record<string, unknown> & { id: DocId }>({ collection, req, where: { id: { equals: id } },
    // Adapter read: version-identical compares published content raw (ids stripped).
    overrideAccess: true,
  } as Parameters<PayloadRequest['payload']['db']['findOne']>[0])
}

/** Path selection only, after checking access to the page. Payload scopes the version status filter to the given locale. */
export async function hasPublishedPageVersion(req: PayloadRequest, collection: string, id: DocId, locale?: string): Promise<boolean> {
  const published = await req.payload.db.findVersions({ collection, req, locale, limit: 1, pagination: false, select: { id: true },
    where: { and: [{ parent: { equals: id } }, { 'version._status': { equals: 'published' } }] },
    // Adapter read: status computes a page's published (or never-published draft) path.
    overrideAccess: true,
  } as Parameters<PayloadRequest['payload']['db']['findVersions']>[0])
  return published.docs.length > 0
}

/** §7.8: status computes a page's published (or never-published draft) path. */
export async function statusPageContent(req: PayloadRequest, collection: string, id: DocId) {
  const locale = usesLocalizedPublication(req, collection) ? publicationLocale(req) : undefined
  const doc = await req.payload.db.findOne<Record<string, unknown> & { id: DocId }>({ collection, req, locale, where: { id: { equals: id } },
    // Adapter read: status computes a page's published (or never-published draft) path.
    overrideAccess: true,
  } as Parameters<PayloadRequest['payload']['db']['findOne']>[0])
  if (!doc || (locale ? pagePublicationStatus(doc, locale) === 'published' : doc._status !== 'draft')) return doc
  // A formerly published locale keeps its main row. A sibling's publication history is independent.
  if (await hasPublishedPageVersion(req, collection, id, locale)) return doc
  // §7.8: status computes a page's published (or never-published draft) path.
  const latest = await req.payload.db.findVersions<Record<string, unknown>>({ collection, req, limit: 1, pagination: false,
    locale, sort: locale ? ['-updatedAt', '-id'] : '-updatedAt',
    where: { and: [{ parent: { equals: id } }, locale ? { 'version._status': { equals: 'draft' } } : { latest: { equals: true } }] },
    // Adapter read: status computes a page's published (or never-published draft) path.
    overrideAccess: true,
  } as Parameters<PayloadRequest['payload']['db']['findVersions']>[0])
  return latest.docs[0] ? { ...latest.docs[0].version, id } : doc
}
