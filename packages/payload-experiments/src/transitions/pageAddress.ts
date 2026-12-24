import type { PayloadRequest, Where } from 'payload'
import { flattenTopLevelFields } from 'payload/shared'
import { placementReader } from '../blocks/placementLocale.js'
import { pagePublicationStatus, publicationLocale, usesLocalizedPublication } from '../blocks/placementPublication.js'
import { hasPublishedPageVersion } from '../db/pageContent.js'
import { normalisePath } from '../runtime/normalisePath.js'
import type { ExperimentsPageCollection } from '../types/contracts.js'

export const PAGE_ADDRESS_FIELDS = ['path', 'slug', 'pageSegment']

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
    const draftById = new Map(candidates.map(row => [String(row.id), row]))
    const eligible = await Promise.all(main.docs.map(async row => {
      if (pagePublicationStatus(row, locale) === 'published') return undefined
      if (await hasPublishedPageVersion(req, entry.slug, row.id, locale)) return matchesPath(row) ? row : undefined
      return draftById.get(String(row.id))
    }))
    const matched = eligible.filter(row => row !== undefined)
    return matched.length === 1 ? matched[0] : undefined
  }
  return candidates.length === 1 ? candidates[0] : undefined
}
