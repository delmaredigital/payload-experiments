import type { PayloadRequest, Where } from 'payload'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { localizedPlacementAfter, placementLocaleContent, mergedPlacementLocales, removedPlacementViews, placementDocumentKey, type PlacementLocaleView } from '../blocks/placementLocale.js'
import { usesLocalizedPublication, type PublicationStatus } from '../blocks/placementPublication.js'
import type { DocId } from '../types/contracts.js'
import { pooledExecutor, txExecutor } from './executor.js'
import { qualifiedTable } from './sql.js'

export interface BulkPlacementRemoval {
  documents: Set<string>
  change?: { collection: string; data?: Record<string, unknown>; draft: boolean; deleting: boolean; all?: { status: PublicationStatus; locales: string[] } }
  refusals: Map<string, string>
}

/** Load the main-table locale rows on the guard's transaction, after its locks.
 * Latest-version locales can contain drafts of an already published locale.
 */
export async function bulkPlacementStatuses(req: PayloadRequest, collection: string, ids: readonly DocId[]) {
  const statuses = new Map<string, Record<string, PublicationStatus>>()
  if (!ids.length) return statuses
  const db = req.payload.db as typeof req.payload.db & Pick<PostgresAdapter, 'tableNameMap' | 'localesSuffix'>
  // Resolve the adapter's table name, including a collection's custom dbName.
  const camelCase = !/[_:.-]|\s/.test(collection) && /[a-z][A-Z]|[A-Z][a-z]/.test(collection)
  const key = camelCase ? collection.replace(/(.)([A-Z]+)/g, (_match, first: string, rest: string) => `${first} ${[...rest].join(' ')}`) : collection
  const main = db.tableNameMap.get(key.toLowerCase().replace(/[\W_]+/g, '_').replace(/^_|_$/g, ''))
  if (!main) throw new Error(`The placement table for ${collection} was not found.`)
  const exec = await req.transactionID == null ? pooledExecutor(req.payload) : txExecutor(req)
  const table = qualifiedTable(exec, `${main}${db.localesSuffix}`)
  const params = ids.map((_, i) => `$${i + 1}`).join(', ')
  const { rows } = await exec.query<{ id: DocId; locale: string; status: PublicationStatus }>(
    `SELECT _parent_id AS id, _locale AS locale, _status AS status FROM ${table} WHERE _parent_id IN (${params})`, [...ids],
  )
  for (const { id, locale, status } of rows) statuses.set(String(id), { ...statuses.get(String(id)), [locale]: status })
  return statuses
}

// Payload starts/ends a transaction per bulk document with this adapter option.
export function usesBulkDocumentTransactions(req: PayloadRequest): boolean {
  return req.payload.db.bulkOperationsSingleTransaction === true
}

const operationRequestState = Symbol('xpPlacementRequestState')
type OperationRequestState = { target: PayloadRequest; failed?: () => void }

/** A distinct operation identity without copying the transaction/context. Native
 * Request accessors and methods must use the original receiver.
 */
export function placementOperationRequest(req: PayloadRequest, fields: Map<PropertyKey, unknown>, failed?: () => void): PayloadRequest {
  const parent = (req as PayloadRequest & { [operationRequestState]?: OperationRequestState })[operationRequestState]
  const state: OperationRequestState = { target: parent?.target ?? req, failed: failed ?? parent?.failed }
  return new Proxy(req, { deleteProperty(target, key) {
    // Transaction deletion must reach the shared request without ending any
    // ancestor operation. Extra wrappers of this operation inherit its cleanup.
    if (key === 'transactionID') {
      state.failed?.()
      return Reflect.deleteProperty(state.target, key)
    }
    return Reflect.deleteProperty(target, key)
  }, get(target, key) {
    if (key === operationRequestState) return state
    if (fields.has(key)) return fields.get(key)
    const value = Reflect.get(target, key, target)
    return typeof Object.getOwnPropertyDescriptor(Request.prototype, key)?.value === 'function' ? value.bind(target) : value
  } })
}

/** Observe Payload's actual, access-filtered bulk selection before it dispatches
 * any document hooks. This request-only proxy adds no reads and never replaces
 * the shared adapter. Matching the original Where node avoids capturing nested
 * access-hook reads. queryDrafts prefixes keys but preserves condition objects.
 * Payload 3's update/delete operations select the entire set before Promise.all.
 */
export function bulkPlacementRequest(req: PayloadRequest, collection: string, where: Where,
  data: Record<string, unknown> | undefined, draft: boolean, deleting: boolean, bulk: BulkPlacementRemoval): PayloadRequest {
  const config = req.payload.config.collections.find(entry => entry.slug === collection)
  const draftOnly = draft && Boolean(config?.versions && config.versions.drafts) && data?._status !== 'published'
  bulk.change = { collection, data, draft: draftOnly, deleting }
  let captured = false
  const matches = (value: unknown, expected: unknown, versions: boolean): boolean => {
    if (value === expected) return true
    if (!versions) return false
    if (!value || !expected || typeof value !== 'object' || typeof expected !== 'object') return false
    const actual = value as Record<string, unknown>
    return Object.entries(expected).every(([key, condition]) => {
      if (key === 'and' || key === 'or') return Array.isArray(actual[key]) && Array.isArray(condition)
        && condition.length === (actual[key] as unknown[]).length
        && condition.every((entry, i) => matches((actual[key] as unknown[])[i], entry, versions))
      return actual[versions ? key === 'id' ? 'parent' : `version.${key}` : key] === condition
    }) && Object.keys(actual).length === Object.keys(expected).length
  }
  const contains = (value: unknown, versions: boolean): boolean => matches(value, where, versions)
    || !!value && typeof value === 'object' && ['and', 'or'].some(key => {
      const children = (value as Record<string, unknown>)[key]
      return Array.isArray(children) && children.some(child => contains(child, versions))
    })
  const database = new Proxy(req.payload.db, {
    get(target, key, receiver) {
      const method = Reflect.get(target, key, receiver)
      if (key !== 'find' && key !== 'queryDrafts') return method
      return async (query: { collection: string; req?: PayloadRequest; where?: Where }) => {
        const selection = !captured && (key !== 'queryDrafts' || 'pagination' in query && query.pagination === false) && query.req === scoped && query.collection === collection && contains(query.where, key === 'queryDrafts')
        const result = await method.call(target, query)
        if (selection) {
          captured = true
          for (const doc of result.docs as Array<{ id: DocId }>) bulk.documents.add(JSON.stringify([collection, String(doc.id)]))
        }
        return result
      }
    },
  })
  const payload = new Proxy(req.payload, { get: (target, key, receiver) => key === 'db' ? database : Reflect.get(target, key, receiver) })
  const scoped = placementOperationRequest(req, new Map<PropertyKey, unknown>([['payload', payload]]))
  return scoped
}

/** Evaluate the common change against the published row seen under E, rather
 * than a draft version or a selection snapshot from before the lock. */
export function bulkRemoves(bulk: BulkPlacementRemoval | undefined, req: PayloadRequest, collection: string,
  doc: Record<string, unknown> & { id: DocId }, slug: string, view: PlacementLocaleView): boolean {
  const change = bulk?.change
  if (!change || change.draft || change.collection !== collection || !bulk!.documents.has(JSON.stringify([collection, String(doc.id)]))) return false
  // locale=all data and the adapter row share the same all-language shape.
  // A single-locale write instead merges its flattened values once.
  const input = req.locale === 'all' ? 'all-locales' : 'localized'
  const pending = { ...(input === 'all-locales' ? doc : placementLocaleContent(req, collection, doc, 'all-locales')), ...change.data }
  const localized = usesLocalizedPublication(req, collection)
  const after = localized ? localizedPlacementAfter(req, collection, doc, doc, pending, { status: change.data?._status ?? pending._status, all: change.all })
    : input === 'all-locales' ? pending : mergedPlacementLocales(req, collection, doc, pending)
  const views = removedPlacementViews(req, collection, doc, after, change.deleting || after.deletedAt != null || after._status === 'draft', 'all-locales')
  return (views.get(slug) ?? []).some(removed => placementDocumentKey(collection, doc.id, removed) === placementDocumentKey(collection, doc.id, view))
}
