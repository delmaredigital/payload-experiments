import type { PayloadRequest, Where } from 'payload'
import { flattenTopLevelFields, formatAdminURL } from 'payload/shared'
import { placementReader } from '../blocks/placementLocale.js'
import { findDraftPageByPath, PAGE_ADDRESS_FIELDS } from '../transitions/pageAddress.js'
import { normalisePath } from '../runtime/normalisePath.js'
import { blockPageSlugs, puckCollections } from '../options.js'
import type { EndpointContext, PageRow, PagesResult } from '../types/endpoints.js'
import { XpRefusal } from '../errors.js'

const PAGE_SIZE = 20
const MAX_PAGE = 1000
const pageResponse = (body: PagesResult) => Response.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
const textValue = (value: unknown) => typeof value === 'string' && value.trim() ? value : undefined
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
  if (path !== null && collection) {
    const found = await collection.findByPath(path, req)
    const main = found
      ? await req.payload.findByID({ collection: slug, id: found.id, req, overrideAccess: false, depth: 0, draft: false, disableErrors: true })
      : await findDraftPageByPath(req, collection, path)
    if (!main) return pageResponse({ docs: [], hasNextPage: false })
    const published = !drafts || main._status === 'published'
    const row = published ? main : await req.payload.findByID({ collection: slug, id: main.id, req, overrideAccess: false, depth: 0, draft: true, disableErrors: true })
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
    if (field.access?.read && !await field.access.read({ req })) return
    return field.name
  })) : []
  const filters = searchable.flatMap((field): Where[] => {
    if (!field) return []
    const term = field === 'slug' || field === 'pageSegment' ? q.replace(/^\/+|\/+$/g, '') : q
    return term ? [{ [field]: { like: term } }] : []
  })
  // A generated address may not have its own queryable field, and a live path
  // can differ from the latest draft. The host's exact lookup covers both cases.
  if (q.startsWith('/') && collection) {
    const found = await collection.findByPath(q, req)
    if (found) filters.push({ id: { equals: found.id } })
  }
  if (q && !filters.length) return pageResponse({ docs: [], hasNextPage: false, totalDocs: 0 })
  const where = filters.length > 1 ? { or: filters } : filters[0]
  const block = options.blocks?.collections.find(entry => entry.slug === slug)
  const puck = options.puck?.enabled && puckCollections(options).some(entry => entry.slug === slug)
  const hasTimestamp = config?.timestamps !== false
  const hasDocCallbacks = collection || blockMode && (block?.appliesTo || options.admin?.editorUrl)
  const metadata = Object.fromEntries([titleField, ...addressFields, ...(hasTimestamp ? ['updatedAt'] : []), ...(drafts ? ['_status'] : [])].map(field => [field, true as const]))
  // Payload applies the read constraint to the latest version when draft is
  // true. A manager scoped to published content needs to browse the live rows.
  const readScope = drafts ? await config?.access?.read?.({ req }) : undefined
  const readDrafts = drafts && !(readScope && typeof readScope === 'object' && requiresPublished(readScope))
  const result = await req.payload.find({ collection: slug, req, overrideAccess: false, depth: 0, draft: readDrafts,
    sort: hasTimestamp ? ['-updatedAt', '-id'] : '-id', limit: PAGE_SIZE, page, where,
    // Host callbacks can inspect arbitrary fields. Only picker metadata leaves this endpoint.
    select: hasDocCallbacks ? undefined : metadata })

  const draftIds = readDrafts ? result.docs.filter(doc => doc._status === 'draft').map(doc => doc.id) : []
  const publishedById = new Map<string, Record<string, unknown>>()
  if (draftIds.length) {
    // Read only the matching live rows, in one bounded query. Whole-page choices
    // use the currently served path even when a newer edit changes that path.
    const live = await req.payload.find({ collection: slug, req, overrideAccess: false, depth: 0, draft: false,
      where: { id: { in: draftIds }, _status: { equals: 'published' } }, limit: PAGE_SIZE,
      select: !blockMode && collection ? undefined : { _status: true } })
    for (const doc of live.docs) if (doc._status === 'published') publishedById.set(String(doc.id), doc)
  }
  const docs = result.docs.flatMap((row): PageRow[] => {
    const placement = reader.read(row, input)
    const doc = placement.doc!
    const live = publishedById.get(String(row.id))
    const published = !drafts || row._status === 'published' || live !== undefined
    const pathDoc = !blockMode && live ? reader.read(live, input).doc! : doc
    const rawPath = collection?.pathOf(pathDoc) ?? null
    const storedAddress = blockMode ? addressFields.reduce<string | undefined>((value, field) => value ?? textValue(pathDoc[field]), undefined) : undefined
    const address = rawPath ?? storedAddress
    const draftAddress = !blockMode && live ? collection?.pathOf(doc) : null
    const updatedAt = textValue(doc.updatedAt)
    const title = doc[titleField]
    const item: PageRow = { id: row.id, title: textValue(title) ?? (typeof title === 'number' ? String(title) : String(row.id)),
      path: rawPath, pathKey: rawPath === null ? null : normalisePath(rawPath), published,
      status: live ? 'changed' : published ? 'published' : 'draft', ...(address ? { address } : {}),
      ...(draftAddress && draftAddress !== rawPath ? { draftAddress } : {}), ...(updatedAt ? { updatedAt } : {}) }
    if (!blockMode) return [item]
    const editor = placement.editor
    if (editor === 'page') return []
    const customUrl = options.admin?.editorUrl?.({ collection: slug, id: row.id, draft: true, editor, doc })
    const editorUrl = textValue(customUrl) ?? formatAdminURL({
      adminRoute: req.payload.config.routes.admin, path: `/collections/${slug}/${encodeURIComponent(String(row.id))}`,
    })
    return [{ ...item, editor, editorUrl }]
  })
  const mayFilter = blockMode && Boolean(block?.appliesTo) && !puck
  return pageResponse({ docs, hasNextPage: page < MAX_PAGE && result.hasNextPage,
    ...(mayFilter ? {} : { totalDocs: result.totalDocs, pagingCounter: result.pagingCounter }) })
}
