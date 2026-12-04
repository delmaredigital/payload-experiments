import type { PayloadRequest, Where } from 'payload'
import { flattenTopLevelFields, formatAdminURL } from 'payload/shared'
import { placementReader } from '../blocks/placementLocale.js'
import { pagePublicationStatus, publicationLocale, usesLocalizedPublication } from '../blocks/placementPublication.js'
import { hasPublishedPageVersion } from '../db/pageContent.js'
import { findDraftPageByPath, findPublishedPageIds, PAGE_ADDRESS_FIELDS } from '../transitions/pageAddress.js'
import { normalisePath } from '../runtime/normalisePath.js'
import { blockPageSlugs, hasPuckEditor } from '../options.js'
import type { EndpointContext, PageRow, PagesResult } from '../types/endpoints.js'
import { XpRefusal } from '../errors.js'

const PAGE_SIZE = 20
const MAX_PAGE = 1000
const MAX_SEARCH_IDS = PAGE_SIZE * MAX_PAGE
const pageResponse = (body: PagesResult) => Response.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
const textValue = (value: unknown) => typeof value === 'string' && value.trim() ? value : undefined
const anyFilter = (filters: Where[]): Where | undefined => filters.length > 1 ? { or: filters } : filters[0]
function requiresPublished(where: Where): boolean {
  const status = Array.isArray(where._status) ? undefined : where._status
  const allowed = status?.in
  return status?.equals === 'published' || allowed === 'published'
    || (Array.isArray(allowed) && allowed.length === 1 && allowed[0] === 'published')
    || Boolean(where.and?.some(requiresPublished))
    || Boolean(where.or?.length && where.or.every(requiresPublished))
}

export async function handlePages<TUser extends { id: string | number }>(req: PayloadRequest, { options }: EndpointContext<TUser>): Promise<Response> {
  const query = new URL(req.url ?? 'http://xp.invalid').searchParams
  const slug = query.get('collection') ?? ''
  const collection = options.pages?.collections.find(entry => entry.slug === slug)
  const blockMode = query.get('mode') === 'block'
  if (blockMode ? !blockPageSlugs(options).includes(slug) : !collection) {
    throw new XpRefusal('unknown-collection', "That page type isn't set up for tests.", undefined, 422)
  }
  const reader = placementReader(req, slug, options)
  const input = req.locale === 'all' ? 'all-locales' : 'localized'
  const path = query.get('path')
  if (path !== null && (blockMode || !path.length || path.length > 2048 || query.has('q'))) throw new XpRefusal('invalid-body', 'Enter a valid request body.', undefined, 422)
  const page = Number(query.get('page') ?? 1)
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_PAGE) throw new XpRefusal('invalid-body', 'Choose a valid page.', undefined, 422)
  const config = req.payload.config.collections.find(entry => entry.slug === slug)
  const fields = flattenTopLevelFields(config?.fields ?? [])
  const title = config?.admin.useAsTitle
  const titleField = title && title !== 'id' ? title : fields.some(field => field.name === 'title') ? 'title' : title ?? 'id'
  const drafts = Boolean(config?.versions && config.versions.drafts)
  const locale = usesLocalizedPublication(req, slug, config) ? publicationLocale(req) : undefined
  if (path !== null && collection) {
    const found = await collection.findByPath(path, req)
    const main = found
      ? await req.payload.findByID({ collection: slug, id: found.id, req, overrideAccess: false, depth: 0, draft: false, disableErrors: true })
      : await findDraftPageByPath(req, collection, path)
    if (!main) return pageResponse({ docs: [], hasNextPage: false })
    const published = !drafts || (locale
      ? Boolean(found && (await findPublishedPageIds(req, slug, [main.id], locale)).has(String(main.id)))
      : pagePublicationStatus(main) === 'published')
    const useMain = published || Boolean(locale && (!found || await hasPublishedPageVersion(req, slug, main.id, locale)))
    const row = useMain ? main : await req.payload.findByID({ collection: slug, id: main.id, req, overrideAccess: false, depth: 0, draft: true, disableErrors: true })
    if (!row) return pageResponse({ docs: [], hasNextPage: false })
    const doc = reader.read(row, input).doc!
    const rawPath = collection.pathOf(doc)
    if (!found && (!rawPath || normalisePath(rawPath) !== normalisePath(path))) return pageResponse({ docs: [], hasNextPage: false })
    return pageResponse({ docs: [{ id: main.id, title: titleField !== 'id' ? textValue(doc[titleField]) ?? '' : '', path: rawPath, pathKey: rawPath === null ? null : normalisePath(rawPath), published }], hasNextPage: false })
  }

  const q = query.get('q')?.trim().slice(0, 100) ?? ''
  const addressFields = PAGE_ADDRESS_FIELDS.filter(name => fields.some(field => field.name === name))
  const searchFields = new Set([titleField, ...addressFields, ...config?.admin.listSearchableFields ?? []])
  const searchable = q ? await Promise.all(fields.map(async field => {
    if ((field.type !== 'text' && field.type !== 'textarea') || field.hidden || field.virtual || !searchFields.has(field.name)) return
    if (config && field.access?.read && !await field.access.read({ req, collection: config })) return
    return field.name
  })) : []
  const filters = searchable.flatMap((field): Where[] => {
    if (!field) return []
    const term = field === 'slug' || field === 'pageSegment' ? q.replace(/^\/+|\/+$/g, '') : q
    return term ? [{ [field]: { like: term } }] : []
  })
  const fieldFilter = anyFilter([...filters])
  // A generated address may not have its own queryable field, and a live path
  // can differ from the latest draft. The host's exact lookup covers both cases.
  if (q.startsWith('/') && collection) {
    const found = await collection.findByPath(q, req)
    if (found) filters.push({ id: { equals: found.id } })
  }
  if (q && !filters.length) return pageResponse({ docs: [], hasNextPage: false, totalDocs: 0 })
  // Payload applies the read constraint to the latest version when draft is
  // true. A manager scoped to published content needs to browse the live rows.
  const readScope = drafts ? await config?.access?.read?.({ req, slug }) : undefined
  const readDrafts = drafts && !(readScope && typeof readScope === 'object' && requiresPublished(readScope))
  let searchTruncated = false
  if (readDrafts && fieldFilter) {
    // Include live matches in the draft query before sorting and paging.
    // Cap the ID lookup to the number of rows the picker can show.
    const matches = await req.payload.find({ collection: slug, req, overrideAccess: false, depth: 0, draft: false,
      where: { and: [{ _status: { equals: 'published' } }, fieldFilter] }, select: { id: true },
      pagination: false, sort: '-id', limit: MAX_SEARCH_IDS + 1 })
    searchTruncated = matches.docs.length > MAX_SEARCH_IDS
    if (matches.docs.length) filters.push({ id: { in: matches.docs.slice(0, MAX_SEARCH_IDS).map(doc => doc.id) } })
  }
  const where = anyFilter(filters)
  const block = options.blocks?.collections.find(entry => entry.slug === slug)
  const hasTimestamp = config?.timestamps !== false
  const hasDocCallbacks = collection || blockMode && (block?.appliesTo || options.admin?.editorUrl)
  const metadata = Object.fromEntries([titleField, ...addressFields, ...(hasTimestamp ? ['updatedAt'] : []), ...(drafts ? ['_status'] : [])].map(field => [field, true as const]))
  const result = await req.payload.find({ collection: slug, req, overrideAccess: false, depth: 0, draft: readDrafts,
    sort: hasTimestamp ? ['-updatedAt', '-id'] : '-id', limit: PAGE_SIZE, page, where,
    // Host callbacks can inspect arbitrary fields. Only picker metadata leaves this endpoint.
    select: hasDocCallbacks ? undefined : metadata })

  const localizedPaths = Boolean(locale && collection && !blockMode)
  const draftIds = readDrafts ? result.docs.filter(doc => localizedPaths || pagePublicationStatus(doc, locale) === 'draft').map(doc => doc.id) : []
  const publishedIds = locale ? await findPublishedPageIds(req, slug, result.docs.map(doc => doc.id), locale) : undefined
  const mainById = new Map<string, { doc: Record<string, unknown>; published: boolean; usePath: boolean }>()
  if (draftIds.length) {
    // Read the matching main rows in one bounded query. Localized drafts can
    // carry a sibling's publication state, so only main confirms what is live.
    const live = await req.payload.find({ collection: slug, req, overrideAccess: false, depth: 0, draft: false,
      where: { id: { in: draftIds }, ...(!localizedPaths ? { _status: { equals: 'published' } } : {}) }, limit: PAGE_SIZE,
      select: !blockMode && collection ? undefined : { _status: true } })
    await Promise.all(live.docs.map(async doc => {
      const published = publishedIds?.has(String(doc.id)) ?? pagePublicationStatus(doc) === 'published'
      if (!published && !localizedPaths) return
      const usePath = published || await hasPublishedPageVersion(req, slug, doc.id, locale)
      mainById.set(String(doc.id), { doc, published, usePath })
    }))
  }
  const docs = result.docs.flatMap((row): PageRow[] => {
    const placement = reader.read(row, input)
    const doc = placement.doc!
    const main = mainById.get(String(row.id))
    const versionPublished = pagePublicationStatus(row, locale) === 'published'
    const published = !drafts || (publishedIds?.has(String(row.id)) ?? main?.published ?? versionPublished)
    const pathDoc = !blockMode && main?.usePath ? reader.read(main.doc, input).doc! : doc
    const rawPath = collection?.pathOf(pathDoc) ?? null
    const storedAddress = blockMode ? addressFields.reduce<string | undefined>((value, field) => value ?? textValue(pathDoc[field]), undefined) : undefined
    const address = rawPath ?? storedAddress
    const draftAddress = !blockMode && main?.usePath ? collection?.pathOf(doc) : null
    const updatedAt = textValue(doc.updatedAt)
    const title = doc[titleField]
    const item: PageRow = { id: row.id, title: textValue(title) ?? (typeof title === 'number' ? String(title) : String(row.id)),
      path: rawPath, pathKey: rawPath === null ? null : normalisePath(rawPath), published,
      status: main?.published && (!localizedPaths || !versionPublished || draftAddress !== rawPath) ? 'changed' : published ? 'published' : 'draft', ...(address ? { address } : {}),
      ...(draftAddress && draftAddress !== rawPath ? { draftAddress } : {}), ...(updatedAt ? { updatedAt } : {}) }
    if (!blockMode) return [item]
    const editor = placement.editor
    if (editor === 'page') return []
    let customUrl: string | undefined
    try {
      customUrl = textValue(options.admin?.editorUrl?.({ collection: slug, id: row.id, draft: true, editor, doc }))
    } catch { /* Keep the default editor link available. */ }
    const editorUrl = customUrl ?? formatAdminURL({
      adminRoute: req.payload.config.routes.admin, path: `/collections/${slug}/${encodeURIComponent(String(row.id))}`,
    })
    return [{ ...item, editor, editorUrl }]
  })
  const mayFilter = blockMode && Boolean(block?.appliesTo) && !hasPuckEditor(options, slug)
  const hasNextPage = page < MAX_PAGE && result.hasNextPage
  const pageLimitReached = !hasNextPage && (result.hasNextPage || searchTruncated)
  return pageResponse({ docs, hasNextPage, ...(pageLimitReached ? { pageLimitReached } : {}),
    ...(mayFilter || searchTruncated ? {} : { totalDocs: result.totalDocs, pagingCounter: result.pagingCounter }) })
}
