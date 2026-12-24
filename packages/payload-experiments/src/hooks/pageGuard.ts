import { refuseNewNestedTests } from './puckNestedTests.js'
import { hasLocalizedFields } from '../transitions/contentFields.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { isDeepStrictEqual } from 'node:util'
import { assertReadCommitted } from '../db/adapter.js'
import type { CollectionAfterChangeHook, CollectionAfterOperationHook, CollectionBeforeChangeHook, CollectionBeforeDeleteHook, CollectionBeforeOperationHook, PayloadRequest } from 'payload'
import { previousPublishedContent, storedContent, placementWriteContent } from '../db/appends.js'
import { lockPlacementScope, sortLockKeys } from '../db/locks.js'
import { txExecutor, pooledExecutor } from '../db/executor.js'
import { normalisePath } from '../runtime/normalisePath.js'
import { XpNoTransactionError, XpRefusal } from '../errors.js'
import { placementGuardCopy, pageGuardCopy, READINESS_COPY } from '../testSurface/copy/readiness.js'
import type { DocId, ResolvedOptions } from '../types/contracts.js'

import { allPlacementSlugs, localizedPlacementAfter, mergedPlacementLocales, placementDocumentPaths, placementReader, selectPlacementLocales } from '../blocks/placementLocale.js'
import { allLocalesStatus, usesLocalizedPublication, type PublicationFlags } from '../blocks/placementPublication.js'
import { isObject } from '../blocks/model.js'
import { placementTests, removableBlockTests, appendPlacementDoc, type PlacementTest } from '../db/placements.js'
import { isPageBusy } from '../db/pageBusy.js'
import { blockRemovalRule, releaseRemovalClaim, observeUnpublishedRemoval, releaseRestoredRemovalClaims, type RemovalClaims } from './blockRemovalRule.js'
import { bulkPlacementRequest, bulkPlacementWhere, placementOperationRequest, usesBulkDocumentTransactions, type BulkPlacementRemoval } from '../db/bulkPlacementRemoval.js'

// beforeChange has no draft argument. Each operation owns a frame, including
// nested same-collection updates and restores on a reused Local API request.
type OperationFrame = PublicationFlags & {
  collection: string; request?: PayloadRequest; draft: boolean; restore: boolean; versionId?: DocId
  isBulk?: boolean; publishSpecificLocale?: string
  pending?: boolean; scoped?: boolean; complete?: boolean; detached?: boolean; parent?: OperationFrame; bulk?: BulkPlacementRemoval
  duplicateFromID?: DocId; selectedLocales?: string[]
  publicationWrites?: Map<string, Set<string>>
}
type Operations = Map<string, OperationFrame[]>
const operationIdentity = Symbol('xpPlacementOperation')
// Execution-local identity survives both concurrent bulk siblings and Payload's
// restoreVersion operation, which caches req before beforeOperation runs.
export const pageGuardOperationScope = new AsyncLocalStorage<OperationFrame | undefined>()
const entryIsFirst = (config: { hooks?: { beforeOperation?: CollectionBeforeOperationHook[] } } | undefined) =>
  !config?.hooks?.beforeOperation || config.hooks.beforeOperation[0] === pageGuardEnterOperation
const operations = (req: PayloadRequest) => req.context.xpPageGuardOperations as Operations | undefined
const requestFrame = (req: PayloadRequest) => (req as PayloadRequest & { [operationIdentity]?: OperationFrame })[operationIdentity]
const operationFrame = (req: PayloadRequest, slug: string): OperationFrame | undefined => {
  const ordered = entryIsFirst(req.payload.config.collections?.find(c => c.slug === slug))
  const own = requestFrame(req)
  // With broken entry order, only this operation's returned token can prove a
  // draft save. Restore bypasses that token on its cached request; Payload sets
  // this sticky marker there before beforeChange (restoreVersion.js:162). Any
  // ambiguity runs the rule: it may refuse, but must never borrow a draft save.
  if (!ordered) return !req.context.isRestoringVersion && own?.collection === slug && !own.restore && !own.complete ? own : undefined
  let frame = pageGuardOperationScope.getStore()
  while (frame && (frame.complete || frame.detached)) frame = frame.parent
  // The request token wins when a preceding hook breaks async entry propagation.
  // Restore alone caches the original request before beforeOperation; accept its
  // execution identity only when the request belongs to its ancestor operation.
  if (own) {
    if (frame?.scoped && frame.restore && frame.collection === slug && frame !== own) {
      let parent = frame.parent
      while (parent && parent !== own) parent = parent.parent
      if (parent === own) return frame
    }
    return own.collection === slug && !own.complete ? own : undefined
  }
  return frame?.scoped && frame.collection === slug && (frame.restore || frame.request === req) ? frame : undefined
}

/** Both Publish All and Restore can return a locale-projected document. */
export function writesAllPublicationLocales(req: PayloadRequest, collection: string): boolean {
  const call = operationFrame(req, collection)
  return Boolean(call && !call.draft && (call.publishAllLocales || call.restore))
}

/** Must be first: buildBeforeOperation invokes its first hook synchronously,
 * before the operation registers its await continuation. Later host hooks may
 * await nested operations; those keep separate async contexts. No IO here.
 */
export const pageGuardEnterOperation: CollectionBeforeOperationHook = ({ args, operation }) => {
  if (operation !== 'create' && operation !== 'update' && operation !== 'restoreVersion' && operation !== 'delete') return
  const call = args as { draft?: boolean; collection: { config: { slug: string; hooks?: { beforeOperation?: CollectionBeforeOperationHook[] } } } }
  if (!entryIsFirst(call.collection.config)) return
  pageGuardOperationScope.enterWith({ collection: call.collection.config.slug, request: args.req as PayloadRequest, draft: call.draft === true,
    restore: operation === 'restoreVersion', pending: true, scoped: true, parent: pageGuardOperationScope.getStore() })
}
export const pageGuardBeforeOperation: CollectionBeforeOperationHook = ({ args, operation }) => {
  const req = args.req as PayloadRequest
  req.context.xpPlacementRemovals ??= { transaction: undefined, tests: new Map() }
  if (operation !== 'create' && operation !== 'update' && operation !== 'restoreVersion' && operation !== 'delete') return
  const call = args as PublicationFlags & { id?: DocId; req: PayloadRequest; publishSpecificLocale?: string; duplicateFromID?: DocId; selectedLocales?: string[]; where?: import('payload').Where; data?: Record<string, unknown>; collection: { config: { slug: string; hooks?: { beforeOperation?: CollectionBeforeOperationHook[] } } } }
  let collections = operations(call.req)
  if (!collections) call.req.context.xpPageGuardOperations = collections = new Map()
  const slug = call.collection.config.slug
  const stack = collections.get(slug) ?? []
  const entered = pageGuardOperationScope.getStore()
  const frame: OperationFrame = entryIsFirst(call.collection.config) && entered?.pending && entered.collection === slug ? entered : { collection: slug, request: req, draft: false, restore: false }
  const isBulk = Boolean(call.where) && (operation === 'update' || operation === 'delete')
  const bulk: BulkPlacementRemoval | undefined = frame.scoped && isBulk ? { documents: new Set(), refusals: new Map() } : undefined
  Object.assign(frame, { request: req, draft: call.draft === true, restore: operation === 'restoreVersion',
    versionId: operation === 'restoreVersion' ? call.id : undefined, isBulk, publishSpecificLocale: call.publishSpecificLocale,
    publishAllLocales: call.publishAllLocales, unpublishAllLocales: call.unpublishAllLocales,
    duplicateFromID: call.duplicateFromID, selectedLocales: call.selectedLocales, bulk, pending: false })
  stack.push(frame)
  collections.set(slug, stack)
  const scoped: PayloadRequest = placementOperationRequest(req, new Map([[operationIdentity, frame]]), () => {
    // Only ordered execution identity can attribute a cached-request rollback
    // to a restore. An unscoped stack entry may be a stale failed restore.
    const executing = pageGuardOperationScope.getStore()
    if (executing?.scoped && executing.restore && !executing.complete && !executing.detached && executing.collection === slug) {
      let parent = executing.parent
      while (parent && parent !== frame) parent = parent.parent
      if (parent === frame) { finishOperation(executing.request ?? req, executing); return }
    }
    // Payload uses the same request for per-document completion and its outer
    // catch. Always detach shared tracking; the exact request token alone keeps
    // bulk policy/selection for later siblings until afterOperation completes it.
    if (isBulk && usesBulkDocumentTransactions(req)) detachOperation(req, frame)
    else finishOperation(req, frame)
  })
  if (!bulk) return { ...args, req: scoped }
  const where = bulkPlacementWhere(call.where!)
  return { ...args, where, req: bulkPlacementRequest(scoped, slug, where, call.data, call.draft === true, operation === 'delete', bulk) }
}
function detachOperation(req: PayloadRequest, frame: OperationFrame): void {
  const collections = operations(req), stack = collections?.get(frame.collection)
  const index = stack?.lastIndexOf(frame)
  if (index != null && index >= 0) stack!.splice(index, 1)
  if (!stack?.length) collections?.delete(frame.collection)
  frame.detached = true
  if (pageGuardOperationScope.getStore() === frame) pageGuardOperationScope.enterWith(frame.parent)
}
function finishOperation(req: PayloadRequest, frame: OperationFrame): void {
  frame.complete = true
  detachOperation(req, frame)
}
// Collection afterError has no operation identity and is REST-only
// (Payload 3.90.2 utilities/routeError.js:69-78). Local API failures call
// killTransaction(args.req) (operations/update.js:362, delete.js:274), whose
// transactionID deletion is observed by the operation's request proxy above.
// Bulk transaction deletion detaches tracking; its request token keeps policy.
export const pageGuardAfterOperation: CollectionAfterOperationHook = ({ req, collection, operation, result }) => {
  // buildAfterOperation passes args.req, including the restore's returned token
  // (Payload 3.90.2 utilities/buildAfterOperation.js:11). Never finish a caller's
  // token as a fallback for an unidentified restore.
  const own = requestFrame(req)
  const identified = own?.collection === collection.slug && !own.complete ? own : operationFrame(req, collection.slug)
  const frame = operation === 'restoreVersion' && !identified?.restore ? undefined : identified
  const bulk = frame?.bulk
  // beforeOperation reports by-id updates as 'update'; afterOperation reports 'updateByID'.
  const mutates = operation === 'create' || operation === 'update' || operation === 'updateByID' || operation === 'restoreVersion' || operation === 'delete' || operation === 'deleteByID'
  // Bulk Local API errors are returned per document, without invoking afterError.
  if (result && typeof result === 'object' && 'errors' in result && Array.isArray(result.errors)) {
    const failed = result.errors.some(error => error && !bulk?.refusals.has(error.message))
    if (failed && bulk) for (const error of result.errors) {
      const conservative = bulk.refusals.get(error?.message)
      if (conservative) error.message = conservative
    }
    for (const error of result.errors) if (error && error.id != null) releaseRemovalClaim(req, collection.slug, error.id)
  }
  if (mutates && frame) finishOperation(req, frame)
  return result
}

function optionsOf(req: PayloadRequest): ResolvedOptions {
  return req.payload.config.custom?.xp as ResolvedOptions
}
function registration(req: PayloadRequest, slug: string) {
  return optionsOf(req).pages?.collections.find(entry => entry.slug === slug)
}
const active = (test: PlacementTest) => test.status === 'running' || test.status === 'paused' || test.status === 'decided'
const documentPathsOf = (req: PayloadRequest, collection: string, rows: Array<Record<string, unknown> | undefined>): string[] => {
  const page = registration(req, collection)
  return page ? placementDocumentPaths(req, collection, rows, 'all-locales', doc => page.pathOf(doc)) : []
}
/** The later audit also recognises arm-select tags; include those ids in its lock superset. */
function taggedIds(value: unknown, ids = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach(v => taggedIds(v, ids))
  else if (isObject(value)) {
    if (typeof value.experiment === 'string' && typeof value.arm === 'string') ids.add(value.experiment)
    Object.values(value).forEach(v => taggedIds(v, ids))
  }
  return ids
}
export function guardExperimentIds(tests: readonly PlacementTest[], slugs: readonly string[], collection: string, paths: readonly string[], held: unknown, tags = new Set<string>(), discovered: readonly DocId[] = []): string[] {
  const excluded = new Set(Array.isArray(held) ? held.map(String) : [])
  const ids = tests.filter(test => slugs.includes(test.slug) || tags.has(String(test.id)) || test.kind === 'page'
    && (!test.pageCollection || test.pageCollection === collection) && test.arms.some(a => typeof a.pageTarget === 'string' && paths.includes(normalisePath(a.pageTarget))))
    .map(test => String(test.id))
  // A candidate may have committed after the broad audit discovery. Its indexed
  // removal lookup must still contribute E, including when it is not running yet.
  return sortLockKeys([...ids, ...discovered.map(String)].filter(id => !excluded.has(id)))
}
function protect(tests: readonly PlacementTest[], path: string): void {
  for (const test of tests) {
    if (test.kind !== 'page' || !active(test) && test.status !== 'archived') continue
    const archived = test.status === 'archived'
    if (archived && (!test.winnerArm || test.discardedAt || test.pagesReleasedAt)) continue
    if (!test.arms.length) throw new XpRefusal('invalid-phase', READINESS_COPY.missingVersions, { experimentId: test.id }, 409)
    const arms = archived ? test.arms.filter(a => a.kind === 'control' || a.key === test.winnerArm) : test.arms
    const matched = arms.find(a => typeof a.pageTarget === 'string' && normalisePath(a.pageTarget) === path)
    if (matched) throw new XpRefusal('locked-placement', pageGuardCopy(test.name, test.status as 'running' | 'paused' | 'decided' | 'archived', archived && matched.key !== test.winnerArm ? 'original' : 'winner'), { experimentId: test.id }, 409)
  }
}
function refuseInteraction(tests: readonly PlacementTest[], beforeSlugs: string[], afterSlugs: string[], beforePaths: string[], afterPaths: string[], collection: string): void {
  const blocks = tests.filter(test => test.kind === 'block' && active(test) && afterSlugs.includes(test.slug))
  const pages = tests.filter(test => test.kind === 'page' && active(test) && (!test.pageCollection || test.pageCollection === collection))
  for (const page of pages) {
    if (!page.arms.some(a => typeof a.pageTarget === 'string' && afterPaths.includes(normalisePath(a.pageTarget)))) continue
    const block = blocks[0]
    if (!block) continue
    const preExisting = beforeSlugs.includes(block.slug) && page.arms.some(a => typeof a.pageTarget === 'string' && beforePaths.includes(normalisePath(a.pageTarget)))
    throw new XpRefusal('interacting-tests', placementGuardCopy(page, block, preExisting), { experimentId: page.id, blockId: block.id }, 409)
  }
}
function mapBusy(error: unknown): never {
  if (isPageBusy(error)) throw new XpRefusal('page-busy', 'This page is being updated by a test right now. Try again in a moment.', undefined, 409, { cause: error })
  throw error
}
export const pageGuardBeforeDelete: CollectionBeforeDeleteHook = async ({ req, id, collection }) => {
  try {
    const page = registration(req, collection.slug)
    // Keep the earlier page guard's baseline read and every refusal intact.
    const localized = usesLocalizedPublication(req, collection.slug, collection)
    const published = page && !localized ? await previousPublishedContent(req, collection.slug, id) : await storedContent(req, collection.slug, id)
    if (!published || published._status === 'draft') return
    if (localized && (!isObject(published._status) || !Object.values(published._status).includes('published'))) return
    const paths = sortLockKeys(documentPathsOf(req, collection.slug, [published]).map(normalisePath))
    const exec = await req.transactionID != null ? txExecutor(req) : pooledExecutor(req.payload)
    let tests = page ? await placementTests(exec) : undefined
    const { views, affected } = await blockRemovalRule.prepare(req, collection.slug, collection.trash && published.deletedAt != null ? undefined : published, {}, true, exec, tests)
    if (!page) {
      if (!affected.length) return
      if (await req.transactionID != null) {
        await assertReadCommitted(req)
        await lockPlacementScope(exec, guardExperimentIds([], [], collection.slug, [], req.context.xpHeldExperiments, new Set(), affected.map(test => test.id)), [])
        tests = (await removableBlockTests(exec, affected.map(test => test.slug))).map(test => ({ ...test, kind: 'block' } as PlacementTest))
      } else tests = affected
    } else if (await req.transactionID != null) {
      await assertReadCommitted(req)
      await lockPlacementScope(exec, guardExperimentIds(tests!, allPlacementSlugs(req, collection.slug, published, 'all-locales'), collection.slug, paths, req.context.xpHeldExperiments, taggedIds(published), affected.map(test => test.id)), paths)
      tests = await placementTests(exec)
    }
    for (const path of paths) protect(tests!.filter(t => !t.pageCollection || t.pageCollection === collection.slug), path)
    if (affected.length) await blockRemovalRule.check(req, tests!, affected, collection.slug, id, true, views, operationFrame(req, collection.slug)?.bulk)
  } catch (error) { mapBusy(error) }
}

export const pageGuardBeforeChange: CollectionBeforeChangeHook = async ({ req, collection, originalDoc, operation, data }) => {
  if (operation !== 'create' && operation !== 'update') return data
  const drafts = Boolean(collection.versions && collection.versions.drafts)
  const call = operationFrame(req, collection.slug)
  if (usesLocalizedPublication(req, collection.slug, collection)) {
    return guardLocalizedSave(req, collection, originalDoc, operation, data, call)
  }
  if (drafts && call?.draft && (call.restore || data._status !== 'published')) {
    await blockRemovalRule.prepare(req, collection.slug, undefined, data, false)
    return data
  }
  const after = operation === 'create' ? data : { ...originalDoc, ...data }
  const options = optionsOf(req)
  try {
    const published = operation === 'create' ? undefined : await previousPublishedContent(req, collection.slug, originalDoc.id as DocId)
    // Preserve the localization-off path and its IO. Localized writes mirror
    // the base Payload uses for this operation's unselected languages.
    const stored = operation === 'create' || !hasLocalizedFields(req.payload.config.collections?.find(entry => entry.slug === collection.slug)?.fields ?? [], req.payload.config) ? published
      : await placementWriteContent(req, collection.slug, originalDoc.id as DocId, published ?? await storedContent(req, collection.slug, originalDoc.id as DocId), { versionId: call?.versionId,
        bulk: call?.isBulk, draft: call?.draft, publishSpecificLocale: call?.publishSpecificLocale, trashing: Boolean(collection.trash && data.deletedAt != null) })
    const before = published?._status === 'draft' ? undefined : published
    const beforeSlugs = allPlacementSlugs(req, collection.slug, before, 'all-locales')
    const rawAfter = mergedPlacementLocales(req, collection.slug, stored, after)
    const afterSlugs = allPlacementSlugs(req, collection.slug, rawAfter, 'all-locales')
    const oldPaths = documentPathsOf(req, collection.slug, [before]), newPaths = documentPathsOf(req, collection.slug, [rawAfter])
    const beforePaths = sortLockKeys(oldPaths.map(normalisePath)), afterPaths = sortLockKeys(newPaths.map(normalisePath))
    const paths = sortLockKeys([...beforePaths, ...afterPaths])
    const exec = await req.transactionID != null ? txExecutor(req) : pooledExecutor(req.payload)
    let tests = await placementTests(exec)
    const trashing = Boolean(collection.trash && after.deletedAt != null)
    const { views, affected, hidden } = await blockRemovalRule.prepare(req, collection.slug, collection.trash && before?.deletedAt != null ? undefined : before, rawAfter, trashing || drafts && after._status !== 'published', exec, tests, 'all-locales')
    const publishes = !drafts || after._status === 'published'
    const noTransaction = () => {
      if (publishes && tests.some(t => t.kind === 'block' && active(t) && afterSlugs.includes(t.slug))) throw new XpNoTransactionError('Save this page with transactions on.')
    }
    if (await req.transactionID == null) noTransaction()
    else {
      try {
        await assertReadCommitted(req)
        await lockPlacementScope(exec, guardExperimentIds(tests, [...beforeSlugs, ...afterSlugs], collection.slug, paths, req.context.xpHeldExperiments, taggedIds([before, rawAfter]), affected.map(test => test.id)), paths)
        tests = await placementTests(exec)
      } catch (error) {
        if (!(error instanceof XpNoTransactionError)) throw error
        // Only a session lost after discovery reaches this fallback. The first discovery
        // read and delete have no fallback: a dead session fails those operations closed.
        tests = await placementTests(pooledExecutor(req.payload))
        noTransaction()
      }
    }
    if (operation === 'update' && before) {
      const unpublishing = drafts && data._status === 'draft'
      const trashing = collection.trash && data.deletedAt != null && !originalDoc.deletedAt
      for (const old of oldPaths) if (unpublishing || trashing || !newPaths.includes(old)) protect(tests.filter(t => !t.pageCollection || t.pageCollection === collection.slug), normalisePath(old))
    }
    if (publishes) refuseNewNestedTests(req, collection.slug, before, rawAfter, tests)
    if (publishes) refuseInteraction(tests, beforeSlugs, afterSlugs, beforePaths, afterPaths, collection.slug)
    if (affected.length) await blockRemovalRule.check(req, tests, affected, collection.slug, originalDoc.id as DocId, trashing || drafts && after._status !== 'published', views, call?.bulk, hidden)
    return data
  } catch (error) { mapBusy(error) }
}

function changedPublicationLocales(req: PayloadRequest, collection: string, before: Record<string, unknown> | undefined,
  after: Record<string, unknown>, locales: ReadonlySet<string>): Set<string> {
  const reader = placementReader(req, collection)
  const result = new Set(locales)
  for (const view of reader.documentViews) {
    if (result.has(view.locale) || !reader.isPublished(before, view) && !reader.isPublished(after, view)) continue
    const previous = reader.read(before, 'all-locales', view).doc
    const next = reader.read(after, 'all-locales', view).doc
    if (!isDeepStrictEqual({ ...previous, updatedAt: undefined }, { ...next, updatedAt: undefined })) result.add(view.locale)
  }
  return result
}

async function guardLocalizedSave(req: PayloadRequest, collection: Parameters<CollectionBeforeChangeHook>[0]['collection'],
  originalDoc: Record<string, unknown> | undefined, operation: 'create' | 'update', data: Record<string, unknown>, call: OperationFrame | undefined) {
  if (call?.draft && (call.restore || operation === 'create' && call.duplicateFromID == null || operation === 'update' && data._status !== 'published')) return data
  const slug = collection.slug
  const id = operation === 'update' ? originalDoc!.id as DocId : undefined
  const key = id == null ? '' : String(id)
  const localization = req.payload.config.localization
  if (!localization) return data
  try {
    const status = allLocalesStatus(req, call, data._status, operation)
    const locales = status && localization.filterAvailableLocales
      ? (await localization.filterAvailableLocales({ locales: localization.locales, req })).map(entry => typeof entry === 'string' ? entry : entry.code)
      : localization.localeCodes
    const all = status ? { status, locales } : undefined
    if (call?.bulk?.change) call.bulk.change.all = all
    const main = id == null ? undefined : await storedContent(req, slug, id)
    const sourceID = id ?? call?.duplicateFromID
    let base = sourceID == null ? undefined : await placementWriteContent(req, slug, sourceID, id == null ? await storedContent(req, slug, sourceID) : main, { versionId: call?.versionId,
      bulk: call?.isBulk, draft: call?.draft, trashing: Boolean(collection.trash && data.deletedAt != null) })
    if (operation === 'create' && call?.selectedLocales?.length && base) {
      base = selectPlacementLocales(req, slug, base, new Set(call.selectedLocales))
    }
    // Restore hooks receive the default locale for validation, but Payload
    // starts with the selected version's entire locale map.
    const after = localizedPlacementAfter(req, slug, main, base, call?.restore ? data : { ...originalDoc, ...data }, {
      status: call?.restore ? data._status : data._status ?? originalDoc?._status, all, restore: call?.restore,
    })
    const requested = new Set(all?.locales ?? (call?.restore || req.locale === 'all' ? locales : [req.locale || localization.defaultLocale]))
    const changed = changedPublicationLocales(req, slug, main, after, requested)
    const reader = placementReader(req, slug)
    const page = registration(req, slug)
    const trashing = Boolean(collection.trash && after.deletedAt != null)
    const before = collection.trash && main?.deletedAt != null ? undefined : main
    const views = reader.documentViews.filter(view => changed.has(view.locale)).map(view => {
      const old = reader.isPublished(before, view) ? reader.read(before, 'all-locales', view) : undefined
      const next = !trashing && reader.isPublished(after, view) ? reader.read(after, 'all-locales', view) : undefined
      const oldPath = old?.doc ? page?.pathOf(old.doc) : undefined
      const nextPath = next?.doc ? page?.pathOf(next.doc) : undefined
      return { beforeSlugs: old?.slugs ?? [], afterSlugs: next?.slugs ?? [], oldPath, nextPath }
    })
    const beforeSlugs = views.flatMap(view => view.beforeSlugs)
    const afterSlugs = views.flatMap(view => view.afterSlugs)
    const paths = sortLockKeys(views.flatMap(({ oldPath, nextPath }) => [oldPath, nextPath].flatMap(path => path == null ? [] : [normalisePath(path)])))
    const exec = await req.transactionID == null ? pooledExecutor(req.payload) : txExecutor(req)
    let tests = await placementTests(exec)
    const removal = await blockRemovalRule.prepare(req, slug, before, after, trashing, exec, tests, 'all-locales')
    const noTransaction = () => {
      if (tests.some(test => test.kind === 'block' && active(test) && afterSlugs.includes(test.slug))) throw new XpNoTransactionError('Save this page with transactions on.')
    }
    if (await req.transactionID == null) noTransaction()
    else {
      try {
        await assertReadCommitted(req)
        await lockPlacementScope(exec, guardExperimentIds(tests, [...beforeSlugs, ...afterSlugs], slug, paths, req.context.xpHeldExperiments, taggedIds([before, after]), removal.affected.map(test => test.id)), paths)
        tests = await placementTests(exec)
      } catch (error) {
        if (!(error instanceof XpNoTransactionError)) throw error
        tests = await placementTests(pooledExecutor(req.payload))
        noTransaction()
      }
    }
    const pageTests = tests.filter(test => !test.pageCollection || test.pageCollection === slug)
    for (const { oldPath, nextPath, beforeSlugs, afterSlugs } of views) {
      if (oldPath != null && oldPath !== nextPath) protect(pageTests, normalisePath(oldPath))
      if (nextPath != null) refuseInteraction(tests, beforeSlugs, afterSlugs, oldPath == null ? [] : [normalisePath(oldPath)], [normalisePath(nextPath)], slug)
    }
    if (!trashing) refuseNewNestedTests(req, slug, before, after, tests, changed)
    if (id != null && removal.affected.length) {
      const removingPage = trashing || [...removal.views.values()].flat().every(view => !reader.isPublished(after, view))
      await blockRemovalRule.check(req, tests, removal.affected, slug, id, removingPage, removal.views, call?.bulk, removal.hidden)
    }
    if (call) (call.publicationWrites ??= new Map()).set(key, changed)
    return data
  } catch (error) { mapBusy(error) }
}

/** Unwrapped: these writes must fail the publish closed, unlike the best-effort audit. */
export const pageGuardAfterChange: CollectionAfterChangeHook = async ({ req, collection, doc, operation }) => {
  const call = operationFrame(req, collection.slug)
  if (usesLocalizedPublication(req, collection.slug, collection)) {
    const write = call?.publicationWrites?.get(operation === 'create' ? '' : String(doc.id))
    if (call?.draft && !write || await req.transactionID == null) return doc
    try {
      const stored = await storedContent(req, collection.slug, doc.id)
      if (!stored) throw new Error('The saved placement row was not found.')
      const reader = placementReader(req, collection.slug)
      const locales = write ?? new Set(reader.views.map(view => view.locale))
      const slugs = new Set(reader.views.flatMap(view => locales.has(view.locale) && reader.isPublished(stored, view)
        && (!collection.trash || stored.deletedAt == null) ? reader.read(stored, 'all-locales', view).slugs : []))
      const claims = req.context.xpPlacementRemovals as RemovalClaims | undefined
      const exec = txExecutor(req)
      for (const test of await placementTests(exec)) {
        if (test.kind !== 'block') continue
        if (active(test) && slugs.has(test.slug)) await appendPlacementDoc(exec, test.id, test.phase, { collection: collection.slug, id: doc.id })
        if (claims && claims.transaction === await req.transactionID) releaseRestoredRemovalClaims(req, collection.slug, { ...stored, id: doc.id }, test, locales)
      }
      return doc
    } catch (error) { mapBusy(error) }
  }
  const drafts = Boolean(collection.versions && collection.versions.drafts)
  if (!call?.draft && (drafts && doc._status !== 'published' || collection.trash && doc.deletedAt != null)) observeUnpublishedRemoval(req, collection.slug, doc.id)
  if (drafts && (doc._status !== 'published' || call?.draft && call.restore)) return doc
  if (await req.transactionID == null) return doc
  try {
    const stored = await storedContent(req, collection.slug, doc.id)
    if (!stored) throw new Error('The saved placement row was not found.')
    const slugs = allPlacementSlugs(req, collection.slug, stored, 'all-locales')
    // A later publish in this transaction can restore an earlier removal. Only
    // clear its claim once the stored published row actually contains the block.
    const claims = req.context.xpPlacementRemovals as RemovalClaims | undefined
    const exec = txExecutor(req)
    for (const test of await placementTests(exec)) {
      if (test.kind === 'block' && active(test) && slugs.includes(test.slug)) await appendPlacementDoc(exec, test.id, test.phase, { collection: collection.slug, id: doc.id })
      if (test.kind === 'block' && claims && claims.transaction === await req.transactionID && stored._status !== 'draft' && stored.deletedAt == null) {
        releaseRestoredRemovalClaims(req, collection.slug, stored as Record<string, unknown> & { id: DocId }, test)
      }
    }
    return doc
  } catch (error) { mapBusy(error) }
}
