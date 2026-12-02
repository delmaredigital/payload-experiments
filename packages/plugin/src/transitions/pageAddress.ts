import type { PayloadRequest, Where } from 'payload'
import { flattenTopLevelFields } from 'payload/shared'
import { placementReader } from '../blocks/placementLocale.js'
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
  const result = await req.payload.find({ collection: entry.slug, req, overrideAccess: false, depth: 0, draft: false,
    pagination: false, limit: 20, where: { and: [{ _status: { equals: 'draft' } }, { or: filters }] } })
  const reader = placementReader(req, entry.slug)
  const input = req.locale === 'all' ? 'all-locales' : 'localized'
  const candidates = result.docs.filter(row => {
    const address = entry.pathOf(reader.read(row, input).doc!)
    return address !== null && normalisePath(address) === key
  })
  return candidates.length === 1 ? candidates[0] : undefined
}
