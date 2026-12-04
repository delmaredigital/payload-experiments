import { Forbidden, ValidationError, type PayloadRequest, type Where } from 'payload'
import { flattenTopLevelFields, formatAdminURL } from 'payload/shared'
import { placementReader } from '../blocks/placementLocale.js'
import { XP_IF_UPDATED_AT_HEADER } from '../constants.js'
import { collectionLabel } from '../collections/labels.js'
import { transactionSession } from '../db/executor.js'
import { lockPagePaths } from '../db/locks.js'
import { committedPageCopyIds } from '../db/pageCopies.js'
import { lockExperimentUpdatedAt } from '../db/staleEdit.js'
import { currentTxid } from '../db/txid.js'
import { XpRefusal } from '../errors.js'
import { safeError } from '../log.js'
import { normalisePath } from '../runtime/normalisePath.js'
import { orphanedPages, PAGE_COPY } from '../testSurface/copy/pages.js'
import { contentBlocks, hasLocalizedFields } from '../transitions/contentFields.js'
import { withTransition } from '../transitions/kernel.js'
import { PAGE_ADDRESS_FIELDS as addressFields } from '../transitions/pageAddress.js'
import { resolvePageCollection } from '../transitions/pageCollection.js'
import { requireCurrentRound } from '../transitions/phaseRecord.js'
import type { Arm, DocId, ExperimentsPageCollection, ResolvedOptions } from '../types/contracts.js'
import type { CopyPagePlan, EndpointContext } from '../types/endpoints.js'
import { readBody } from './readBody.js'
import { routeId } from './routeId.js'
import { relationshipId } from '../transitions/checkStart.js'

const homeFields = ['isHomepage', 'homepage', 'isHomePage']
const invalid = () => new XpRefusal('invalid-body', PAGE_COPY.copyUnavailable, undefined, 422)
const refused = (message: string = PAGE_COPY.copyUnavailable) => new XpRefusal('copy-unavailable', message, undefined, 422)
const transactionLost = () => new XpRefusal('transaction-lost', PAGE_COPY.copyTransactionLost, undefined, 500)
const stale = (label?: string) => new XpRefusal('stale-edit', PAGE_COPY.copyChanged(label), undefined, 409)
const response = (value: unknown) => Response.json(value, { headers: { 'Cache-Control': 'private, no-store' } })

async function readTest(req: PayloadRequest, id: DocId) {
  const doc = await req.payload.findByID({ collection: 'xp-experiments', id, req, overrideAccess: false, depth: 0, disableErrors: true })
  if (!doc) throw new XpRefusal('not-found', PAGE_COPY.copyChanged(), undefined, 404)
  return doc
}

type Field = import('payload').Field
/** Payload's duplicate hydrates source fields with overrideAccess internally. */
function hasProtectedFields(fields: Field[], config: PayloadRequest['payload']['config'], seen = new Set<Field>()): boolean {
  return fields.some(field => {
    if (seen.has(field) || 'disableDuplicate' in field && field.disableDuplicate) return false
    seen.add(field)
    return Boolean('access' in field && field.access?.read ||
      'fields' in field && hasProtectedFields(field.fields, config, seen) ||
      field.type === 'tabs' && field.tabs.some(tab => tab.access?.read || hasProtectedFields(tab.fields, config, seen)) ||
      field.type === 'blocks' && contentBlocks(field, config.blocks).some(block => hasProtectedFields(block.fields, config, seen)))
  })
}

async function readOriginal(req: PayloadRequest, collection: string, id: DocId, label?: string) {
  const read = (draft: boolean) => req.payload.findByID({ collection, id, draft, depth: 0, req, overrideAccess: false, disableErrors: true })
  const published = await read(false)
  const latest = await read(true)
  if (!published || published._status !== 'published' || !latest || latest._status !== 'published' ||
    typeof published.updatedAt !== 'string' || published.updatedAt !== latest.updatedAt) throw refused(PAGE_COPY.copyOriginal(label))
  return published
}

export async function preparePageCopy<TUser extends { id: DocId }>(req: PayloadRequest, options: ResolvedOptions<TUser>,
  test: Awaited<ReturnType<typeof readTest>>, key: string, confirmed?: CopyPagePlan) {
  const arms = (test.arms as Arm[] | undefined) ?? []
  const control = arms.find(arm => arm.kind === 'control')
  if (confirmed) {
    if (confirmed.updatedAt !== test.updatedAt) throw stale(control?.label)
  }
  if (test.kind !== 'page' || !['draft', 'stopped'].includes(test.status)) throw stale(control?.label)
  const arm = arms.find(arm => arm.key === key && arm.kind === 'variant')
  if (!arm || arm.pageTarget) throw stale(control?.label)
  const originalPath = control?.pageTarget
  const entry = await resolvePageCollection(req, options, { pageCollection: test.pageCollection, arms }, true)
  if (!entry?.copy) throw new XpRefusal('copy-not-enabled', PAGE_COPY.copyNotEnabled, undefined, 422)
  if (!originalPath) throw refused(PAGE_COPY.copyChooseOriginal(control?.label))
  const overridesFor = entry.copy === true ? undefined : entry.copy.overrides
  const config = req.payload.collections[entry.slug]?.config
  if (!config || config.upload || config.timestamps === false) throw refused()
  if (hasProtectedFields(config.fields, req.payload.config)) throw refused(PAGE_COPY.copyProtected)
  if (config.disableDuplicate) throw refused(PAGE_COPY.copyDisabled)
  if (!config.versions?.drafts) throw refused(PAGE_COPY.copyNoDrafts)
  if (hasLocalizedFields(config.fields, req.payload.config)) throw refused(PAGE_COPY.copyLocalized(control?.label))

  const match = await entry.findByPath(originalPath, req)
  if (!match?.published) throw refused(PAGE_COPY.copyOriginal(control?.label))
  const original = await readOriginal(req, entry.slug, match.id, control?.label)
  const sourcePath = entry.pathOf(original)
  if (!sourcePath || normalisePath(sourcePath) !== normalisePath(originalPath)) throw refused(PAGE_COPY.copyOriginal(control?.label))
  const reader = placementReader(req, entry.slug, options)
  if (reader.read(original, 'localized').slugs.length) throw refused(PAGE_COPY.copyEmbeddedTest(control?.label))

  const fields = flattenTopLevelFields(config.fields)
  const useAsTitle = config.admin.useAsTitle
  const titleField = typeof useAsTitle === 'string' && !addressFields.includes(useAsTitle) && useAsTitle !== 'id' ? useAsTitle : 'title'
  const homeFlags = fields.flatMap(field => field.type === 'checkbox' && typeof field.name === 'string' && homeFields.includes(field.name) ? [field.name] : [])
  const requiredUniqueFields = fields.flatMap(field =>
    typeof field.name === 'string' && 'unique' in field && field.unique && 'required' in field && field.required ? [field.name] : [])
  const hasSlugHistory = fields.some(field => field.name === 'slugHistory' && (field.type === 'array' || field.type === 'json'))
  const position = arms.filter(arm => arm.kind === 'variant').indexOf(arm)
  const suffix = `-variant-${String.fromCharCode(97 + position)}`
  const base = normalisePath(originalPath)
  const rootName = addressFields.map(name => original[name]).find((value): value is string =>
    typeof value === 'string' && /^\/?[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*\/?$/i.test(value))
  const pathBase = base === '/' ? `/${rootName?.replace(/^\/+|\/+$/g, '') ?? 'home'}` : base
  const used = new Set(arms.flatMap(item => item.pageTarget ? [normalisePath(item.pageTarget)] : []))
  for (let attempt = 1; attempt <= 30; attempt++) {
    const ending = attempt === 1 ? suffix : `${suffix}-${attempt}`
    const path = pathBase + ending
    if (confirmed && path !== confirmed.path || used.has(path)) continue
    const data: Record<string, unknown> = Object.fromEntries(homeFlags.map(name => [name, false]))
    if (hasSlugHistory) data.slugHistory = []
    if (typeof original[titleField] === 'string') data[titleField] = original[titleField]
    for (const field of fields) {
      if (field.type !== 'text' || field.virtual || !addressFields.includes(field.name)) continue
      const value = original[field.name]
      if (typeof value !== 'string' || !value.trim() || value === '/') {
        data[field.name] = field.name === 'path' ? path : field.name === 'pageSegment' ? path.split('/').at(-1) : path.slice(1)
      } else if (field.name === 'pageSegment' || base === '/' || base.endsWith(normalisePath('/' + value.replace(/^\/+/, '')))) {
        data[field.name] = normalisePath(value) + ending
      }
    }
    if (overridesFor) {
      const overrides = await overridesFor({ ...original }, { req, path, suffix: ending })
      if (overrides === null) throw refused()
      Object.assign(data, overrides)
    }
    const proposed = { ...original, ...data }
    const projectedPath = entry.pathOf(proposed)
    if (projectedPath === null || normalisePath(projectedPath) !== path ||
      !path.startsWith('/') || path.startsWith('//') || /[?#\\\s]/.test(path) || homeFlags.some(name => proposed[name] !== false)) throw refused(PAGE_COPY.copyAddress)
    // A checked read cannot see a hidden page. Require the inferred address to
    // depend on a unique field, so the insert also checks hidden and racing rows.
    if (!overridesFor && !fields.some(field => field.type === 'text' && field.unique &&
      typeof data[field.name] === 'string' && addressFields.includes(field.name) &&
      entry.pathOf({ ...proposed, [field.name]: original[field.name] }) !== projectedPath)) throw refused(PAGE_COPY.copyAddress)
    const rawTitle = proposed[titleField]
    const title = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle : path
    const addressQueries: Where[] = fields.flatMap(field => field.type === 'text' && !field.virtual &&
      addressFields.includes(field.name) && (field.name !== 'pageSegment' || field.unique) && typeof data[field.name] === 'string' ? [{ [field.name]: { equals: data[field.name] } }] : [])
    // findByPath can report an occupied published address even when the latest draft changed it.
    if (await entry.findByPath(path, req)) continue
    if (addressQueries.length) {
      const occupied = (draft: boolean) => req.payload.find({ collection: entry.slug, req, overrideAccess: false, draft,
        depth: 0, limit: 1, pagination: false, where: { or: addressQueries } })
      if ((await occupied(false)).docs.length || (await occupied(true)).docs.length) continue
    }
    const plan = { title, path, phase: test.phase as number, updatedAt: test.updatedAt as string,
      originalId: original.id, originalUpdatedAt: original.updatedAt as string }
    if (confirmed && (title !== confirmed.title || String(plan.originalId) !== String(confirmed.originalId) ||
      plan.originalUpdatedAt !== confirmed.originalUpdatedAt)) throw stale(control?.label)
    return { plan, data, entry, titleField, homeFlags, hasSlugHistory, requiredUniqueFields, original, arms, reader }
  }
  if (confirmed) throw stale(control?.label)
  throw refused(PAGE_COPY.copyAddress)
}

async function reportOrphanedCopies(req: PayloadRequest, entry: ExperimentsPageCollection, ids: DocId[], titleField: string) {
  const committed = await committedPageCopyIds(req.payload, entry.slug, ids)
  if (!committed.length) return
  const pages = await Promise.all(committed.map(async id => {
    try {
      const page = await req.payload.findByID({ collection: entry.slug, id, req, overrideAccess: false, draft: false, depth: 0, disableErrors: true })
      if (page) {
        const title = page[titleField]
        const path = entry.pathOf(page)
        return { id, ...(typeof title === 'string' && title.trim() ? { title } : {}), path }
      }
    } catch (cause) {
      req.payload.logger.warn({ err: safeError(cause), collection: entry.slug, id }, 'Could not read a committed test page copy')
    }
    return { id, path: null }
  }))
  const label = collectionLabel(req.payload.collections[entry.slug]?.config.labels.plural, entry.slug, req)
  throw new XpRefusal('copy-orphaned', orphanedPages(pages, label), { collection: entry.slug, pages }, 500)
}

async function confirmBody(req: PayloadRequest): Promise<CopyPagePlan & { arm: string }> {
  const value = await readBody(req).catch(() => null) as Partial<CopyPagePlan & { arm: string }> | null
  if (!value || typeof value.arm !== 'string' || !Number.isSafeInteger(value.phase) ||
    typeof value.path !== 'string' || typeof value.title !== 'string' ||
    typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)) ||
    typeof value.originalUpdatedAt !== 'string' || !(typeof value.originalId === 'number' || typeof value.originalId === 'string') ||
    req.headers.get(XP_IF_UPDATED_AT_HEADER) !== value.updatedAt) throw invalid()
  return value as CopyPagePlan & { arm: string }
}

export async function handleDuplicateOriginal<TUser extends { id: DocId }>(req: PayloadRequest, { options }: EndpointContext<TUser>) {
  const id = routeId(req)
  if (id === undefined) throw invalid()
  let controlLabel: string | undefined
  const readCopyTest = async () => {
    const test = await readTest(req, id)
    controlLabel = (test.arms as Arm[] | undefined)?.find(arm => arm.kind === 'control')?.label
    return test
  }
  try {
    if (req.method === 'GET') {
      const arm = new URL(req.url ?? 'http://xp.invalid').searchParams.get('arm')
      if (!arm) throw invalid()
      const { plan } = await preparePageCopy(req, options, await readCopyTest(), arm)
      return response(plan)
    }
    const confirmed = await confirmBody(req)
    const before = await readCopyTest()
    const { result } = await withTransition(req, {
      experimentId: id, layerId: relationshipId(before.layer), bump: false, edit: true, requireOwnedTransaction: true,
    }, async ({ exec }) => {
      const transactionId = await req.transactionID
      const xid = await currentTxid(exec)
      const isLive = async () => await req.transactionID === transactionId &&
        await transactionSession(req).then(() => currentTxid(exec)).catch(() => undefined) === xid
      const test = await readCopyTest()
      requireCurrentRound(confirmed.phase, test.phase)
      await lockPagePaths(exec, [confirmed.path])
      const updatedAt = await lockExperimentUpdatedAt(exec, id)
      if (updatedAt === null || new Date(updatedAt).getTime() !== Date.parse(confirmed.updatedAt)) throw stale(controlLabel)
      const { plan, data, entry, titleField, homeFlags, hasSlugHistory, requiredUniqueFields, original, arms, reader } = await preparePageCopy(req, options, test, confirmed.arm, confirmed)
      if (!await isLive()) throw transactionLost()
      const previous = req.context.xpDuplicate
      const tracking = { collection: entry.slug, created: [] as DocId[] }
      req.context.xpDuplicate = tracking
      let created
      try {
        created = await req.payload.duplicate({ collection: entry.slug, id: original.id, req, overrideAccess: false, draft: true, depth: 0, data })
      } catch (cause) {
        await reportOrphanedCopies(req, entry, tracking.created, titleField)
        if (cause instanceof Forbidden) throw new XpRefusal('copy-no-access', PAGE_COPY.copyNoAccess, undefined, 422)
        if (cause instanceof ValidationError &&
          cause.data?.errors.some(error => error.message === (req.t?.('error:valueMustBeUnique') ?? 'Value must be unique'))) {
          throw new XpRefusal('copy-unique-field', PAGE_COPY.copyUnique, undefined, 422)
        }
        throw cause
      } finally {
        if (previous === undefined) delete req.context.xpDuplicate
        else req.context.xpDuplicate = previous
      }
      if (!await isLive()) {
        await reportOrphanedCopies(req, entry, [...tracking.created, created.id], titleField)
        throw transactionLost()
      }
      // Read the main row as the manager. A host hook can replace the title,
      // address or status during Create, so verify before linking the copy.
      const copy = await req.payload.findByID({ collection: entry.slug, id: created.id, req, overrideAccess: false, draft: false, depth: 0, disableErrors: true })
      const copyPath = copy && entry.pathOf(copy)
      const rawTitle = copy?.[titleField]
      const copyTitle = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle : plan.path
      if (!copy || copy._status !== 'draft' || !copyPath || normalisePath(copyPath) !== plan.path || copyTitle !== plan.title ||
        homeFlags.some(name => copy[name] !== false) || (hasSlugHistory && (!Array.isArray(copy.slugHistory) || copy.slugHistory.length > 0)) || reader.read(copy, 'localized').slugs.length) throw refused()
      if (requiredUniqueFields.some(name => copy[name] == null || copy[name] === '')) throw refused()
      if ((await readOriginal(req, entry.slug, original.id, controlLabel)).updatedAt !== original.updatedAt) throw stale(controlLabel)
      const occupant = await entry.findByPath(plan.path, req)
      if (occupant && (occupant.published || String(occupant.id) !== String(copy.id))) throw refused(PAGE_COPY.copyAddress)
      if (!await isLive()) throw transactionLost()
      const doc = await req.payload.update({ collection: 'xp-experiments', id, req, overrideAccess: false, depth: 0,
        data: { arms: arms.map(arm => arm.key === confirmed.arm ? { ...arm, pageTarget: copyPath } : arm) } })
      if (!await isLive()) throw transactionLost()
      return { doc, copy, collection: entry.slug, path: copyPath, title: plan.title }
    })
    const { copy, collection, path, title, doc } = result
    let editorUrl = formatAdminURL({ adminRoute: req.payload.config.routes.admin, path: `/collections/${collection}/${encodeURIComponent(String(copy.id))}` })
    try {
      editorUrl = options.admin?.editorUrl?.({ collection, id: copy.id, draft: true, editor: 'page', doc: copy }) || editorUrl
    } catch (cause) { req.payload.logger.warn({ err: safeError(cause), collection }, 'Could not open the copied test page in its custom editor') }
    return response({ doc, copy: { id: copy.id, title, path, editorUrl } })
  } catch (cause) {
    if (cause instanceof XpRefusal) throw cause
    if (cause instanceof Forbidden) throw refused(PAGE_COPY.copyOriginal(controlLabel))
    req.payload.logger.warn({ err: safeError(cause), experimentId: id }, 'Could not make a test page copy')
    throw refused()
  }
}
