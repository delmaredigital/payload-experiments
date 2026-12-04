import type { PayloadRequest, Where } from 'payload'
import { flattenTopLevelFields } from 'payload/shared'
import { localeRequest, placementReader } from '../blocks/placementLocale.js'
import { publicationLocale, usesLocalizedPublication } from '../blocks/placementPublication.js'
import { hasPublishedPageVersion } from '../db/pageContent.js'
import { normalisePath } from '../runtime/normalisePath.js'
import type { DocId, ExperimentsPageCollection } from '../types/contracts.js'

export const PAGE_ADDRESS_FIELDS = ['path', 'slug', 'pageSegment']

/** Local API output can inherit a fallback locale's status. The filter reads the selected locale's main row. */
export async function findPublishedPageIds(req: PayloadRequest, collection: string, ids: DocId[], locale: string): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const viewReq = localeRequest(req, { locale, fallbackLocale: false })
  const { docs } = await req.payload.find({ collection, req: viewReq, fallbackLocale: false, overrideAccess: false, depth: 0, draft: false,
    pagination: false, limit: ids.length, select: { id: true }, where: { id: { in: ids }, _status: { equals: 'published' } } })
  return new Set(docs.map(doc => String(doc.id)))
}

/** Hosts can resolve drafts in findByPath. For simple addresses, the admin also
 * recognizes never-published drafts when a host lookup only sees live pages. */
export async function findDraftPageByPath(req: PayloadRequest, entry: ExperimentsPageCollection, path: string) {
  const config = req.payload.collections?.[entry.slug]?.config ??
    req.payload.config.collections?.find(collection => collection.slug === entry.slug)
  if (!config?.versions?.drafts) return undefined
  const key = normalisePath(path)
  const relative = key.replace(/^\/+/, '')
  const segment = relative.split('/').at(-1)
  const unprefixed = relative.slice(relative.indexOf('/') + 1)
  const filters: Where[] = flattenTopLevelFields(config.fields).flatMap(field => {
    if (field.type !== 'text' || field.virtual || !PAGE_ADDRESS_FIELDS.includes(field.name)) return []
    const values = field.name === 'pageSegment' ? [segment] : [relative, unprefixed, segment]
    const candidates = [...new Set(values.flatMap(value => value ? [value, '/' + value, value + '/', '/' + value + '/'] : []))]
    return candidates.length ? [{ [field.name]: { in: candidates } }] : []
  })
  if (!filters.length) return undefined
  const locale = usesLocalizedPublication(req, entry.slug, config) ? publicationLocale(req) : undefined
  const result = await req.payload.find({ collection: entry.slug, req, overrideAccess: false, depth: 0, draft: Boolean(locale),
    pagination: false, limit: 20, where: locale ? { or: filters } : { and: [{ _status: { equals: 'draft' } }, { or: filters }] } })
  const reader = placementReader(req, entry.slug)
  const input = req.locale === 'all' ? 'all-locales' : 'localized'
  const matchesPath = (row: Record<string, unknown>) => {
    const address = entry.pathOf(reader.read(row, input).doc!)
    return address !== null && normalisePath(address) === key
  }
  const candidates = result.docs.filter(matchesPath)
  if (locale) {
    const main = await req.payload.find({ collection: entry.slug, req, overrideAccess: false, depth: 0, draft: false,
      pagination: false, limit: 40, where: { or: [...filters, { id: { in: candidates.map(row => row.id) } }] } })
    const published = await findPublishedPageIds(req, entry.slug, main.docs.map(row => row.id), locale)
    const draftById = new Map(candidates.map(row => [String(row.id), row]))
    const eligible = await Promise.all(main.docs.map(async row => {
      if (published.has(String(row.id))) return undefined
      if (await hasPublishedPageVersion(req, entry.slug, row.id, locale)) return matchesPath(row) ? row : undefined
      return draftById.get(String(row.id))
    }))
    const matched = eligible.filter(row => row !== undefined)
    return matched.length === 1 ? matched[0] : undefined
  }
  return candidates.length === 1 ? candidates[0] : undefined
}
