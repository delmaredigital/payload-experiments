import { placementReader, type PlacementInput } from '../blocks/placementLocale.js'
import { publishedInLocale, usesLocalizedPublication } from '../blocks/placementPublication.js'
import { puckExperimentSlug } from '../puck/experimentSlug.js'
import { puckVisibility } from '../puck/visibility.js'
import { EXPERIMENT_BLOCK_SLUG, hostBlocks } from '../blocks/model.js'
import { safeError } from '../log.js'
import { isDeepStrictEqual } from 'node:util'
import type { CollectionAfterChangeHook, CollectionBeforeChangeHook } from 'payload'
import { XpTransactionIsolationError } from '../db/adapter.js'
import { appendContentChange, contentChangeSavepoint, previousPublishedContent, runningContentExperiment, storedContent } from '../db/appends.js'
import { txExecutor } from '../db/executor.js'
import { pageContentBindings } from '../db/pageBindings.js'
import { sortLockKeys } from '../db/locks.js'
import { writesAllPublicationLocales } from '../hooks/pageGuard.js'
import { normalisePath } from '../runtime/normalisePath.js'
import { comparableContent } from '../transitions/pageVersions.js'
import { puckCollections } from '../options.js'
import { withTransition } from '../transitions/kernel.js'
import type { DocId, ResolvedOptions } from '../types/contracts.js'
import { normaliseContentRelationships } from './normaliseContentRelationships.js'

type Binding = { field: 'slug' | 'id'; value: DocId; contents: unknown[] }
const slots = ['control', 'variantA', 'variantB', 'variantC'] as const
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

function bindings(data: unknown, puck: boolean): Map<string, Binding> {
  const found = new Map<string, Binding>()
  const visibility = puck ? puckVisibility(data) : undefined
  function add(field: Binding['field'], value: DocId, content: unknown) {
    const key = field + ':' + value
    const binding = found.get(key) ?? { field, value, contents: [] }
    binding.contents.push(content)
    found.set(key, binding)
  }
  function walk(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(walk); return }
    if (!object(value) || visibility?.get(value)?.hidden) return
    if (puck && value.type === 'ExperimentSlot' && object(value.props)) {
      const props = value.props
      const slug = puckExperimentSlug(props.experiment)
      if (typeof slug === 'string' && slug) add('slug', slug, {
        id: props.id, ...Object.fromEntries(slots.map(slot => [slot, props[slot] ?? []])),
      })
    } else if (!puck) {
      // Arm-select stores { experiment, arm }. The containing host row owns the
      // content (e.g. vars[].experimentArm + vars[].blocks), not the tag alone.
      for (const tag of Object.values(value)) {
        if (object(tag) && typeof tag.experiment === 'string' && tag.experiment && typeof tag.arm === 'string') {
          add('id', tag.experiment, value)
        }
      }
    }
    Object.values(value).forEach(walk)
  }
  walk(data)
  return found
}

type Baseline = { collection: string; id: DocId; doc?: Record<string, unknown>; publishAllLocales?: boolean }
const baselineKey = (collection: string, id: DocId) => `${collection}:${id}`

/** Paired raw beforeChange capture: previousDoc may be an autosaved draft. */
export async function capturePublishedContent({ req, collection, originalDoc, operation, data }: Parameters<CollectionBeforeChangeHook>[0]): Promise<void> {
  if (await req.transactionID == null) {
    req.payload.logger?.debug('[payload-experiments] contentChanges baseline skipped without a transaction')
    return
  }
  const id = operation === 'create' ? '__create__' : originalDoc.id as DocId
  const baselines = (req.context.xpPublishedContent ??= {}) as Record<string, Baseline>
  const key = baselineKey(collection.slug, id)
  delete baselines[key]
  const audit = await contentChangeSavepoint(txExecutor(req), async () => operation === 'create' ? undefined
    : collection.versions && collection.versions.drafts ? previousPublishedContent(req, collection.slug, id)
      : storedContent(req, collection.slug, id))
  if (!audit.ok) throw audit.error
  // Payload 3 passes the original status map to beforeChange on Publish All,
  // including on host collections that install the audit without the guard.
  const publishAllLocales = data?._status === 'published' && object(originalDoc?._status)
  baselines[key] = { collection: collection.slug, id, doc: audit.result, publishAllLocales }
}

type ContentChangeArgs = Pick<Parameters<CollectionAfterChangeHook>[0], 'doc' | 'previousDoc' | 'req' | 'collection'>

/** Publish-only host helper. Audit failures are logged after savepoint recovery. */
export async function recordContentChange(args: ContentChangeArgs): Promise<void> {
  try { await auditContentChange(args) }
  catch (error) {
    try {
      // The isolation check already logged the reason once for this transaction.
      if (error instanceof XpTransactionIsolationError) return
    } catch { /* Report host errors whose prototype cannot be inspected. */ }
    try { console.error('[payload-experiments] contentChanges failed; the document was saved without it', safeError(error)) }
    catch { /* Logging must never break a host save. */ }
  }
}

async function auditContentChange({ doc, previousDoc, req, collection }: ContentChangeArgs): Promise<void> {
  const drafts = Boolean(collection.versions && collection.versions.drafts)
  const localizedStatus = usesLocalizedPublication(req, collection.slug, collection)
  const statusMap = localizedStatus && object(doc._status)
  const baselines = req.context.xpPublishedContent as Record<string, Baseline> | undefined
  const creating = previousDoc?.id == null
  const key = baselineKey(collection.slug, creating ? '__create__' : doc.id)
  const baseline = baselines?.[key]
  // Restore can supply the raw previous version alongside a projected result.
  const allLocales = localizedStatus && (statusMap || req.locale === 'all' || baseline?.publishAllLocales
    || object(previousDoc?._status) || (creating && doc._status === 'published') || writesAllPublicationLocales(req, collection.slug))
  if (drafts && !allLocales && doc._status !== 'published') return
  if (await req.transactionID == null) {
    req.payload.logger?.debug('[payload-experiments] contentChanges skipped without a transaction')
    return
  }
  if (baselines) delete baselines[key]
  // Missing capture must never turn an unchanged publish into a false marker.
  if (drafts && !baseline) {
    req.payload.logger?.debug('[payload-experiments] contentChanges skipped without a captured published baseline')
    return
  }
  const options = req.payload.config.custom?.xp as ResolvedOptions | undefined
  const registration = puckCollections(options ?? {}).find(entry => entry.slug === collection.slug)
  const reader = placementReader(req, collection.slug, options ?? {})
  const changesOne = (previous: unknown, current: unknown) => {
    const after = bindings(registration && object(current) ? current[registration.field] : current, Boolean(registration) && reader.read(object(current) ? current : undefined, 'localized').editor === 'puck')
    const before = bindings(registration && object(previous) ? previous[registration.field] : previous, Boolean(registration) && reader.read(object(previous) ? previous : undefined, 'localized').editor === 'puck')
    const blockRegistration = options?.blocks?.collections.find(entry => entry.slug === collection.slug)
    for (const [row, found] of [[previous, before], [current, after]] as const) {
      if (!blockRegistration || !object(row) || reader.read(row, 'localized').editor !== 'blocks') continue
      for (const block of hostBlocks(row[blockRegistration.field])) {
        if (block.blockType !== (blockRegistration.blockSlug ?? EXPERIMENT_BLOCK_SLUG) || typeof block.experiment !== 'string') continue
        const key = 'slug:' + block.experiment
        const binding = found.get(key) ?? { field: 'slug' as const, value: block.experiment, contents: [] }
        binding.contents.push(block.slots)
        found.set(key, binding)
      }
    }
    return [...new Set([...before.keys(), ...after.keys()])]
      .filter(key => !isDeepStrictEqual(before.get(key)?.contents, after.get(key)?.contents))
      .map(key => after.get(key) ?? before.get(key)!)
  }
  // Include discovery reads in the savepoint: a SQL read error also aborts Postgres.
  // An explicit host call must supply its afterChange request's transaction.
  const executor = txExecutor(req)
  const audit = await contentChangeSavepoint(executor, async () => {
    // Compare like with like. A captured baseline is adapter-raw, so it meets the stored row after the
    // write. Without one, previousDoc and doc are both afterRead documents (same locale projection,
    // hidden fields and field hooks) that differ only in depth, so only relationships are normalised.
    const localization = req.payload.config.localization
    const locales = localization ? localization.localeCodes : []
    const normalise = (value: unknown) => normaliseContentRelationships(value, collection.fields, req.payload.config.blocks, locales)
    let beforeRow: unknown, afterRow: unknown
    if (baseline) {
      const current = await storedContent(req, collection.slug, doc.id)
      if (!current) throw new Error('The saved content row was not found.')
      beforeRow = baseline.doc
      afterRow = current
    } else { beforeRow = normalise(previousDoc); afterRow = normalise(doc) }
    const previous = object(beforeRow) ? beforeRow : undefined
    const current = object(afterRow) ? afterRow : undefined
    const locale = req.locale || (localization ? localization.defaultLocale : '')
    const contentViews = (input: PlacementInput) => {
      const views = input === 'all-locales' ? reader.documentViews : [undefined]
      return views.flatMap(view => {
        // Draft versions can carry published statuses for untouched locales.
        // Compare the main row and only the views this save can publish.
        if (localizedStatus && view && ((!allLocales && view.locale !== locale)
          || (statusMap && !publishedInLocale(doc, view.locale)) || !publishedInLocale(current, view.locale))) return []
        const before = localizedStatus && view && !publishedInLocale(previous, view.locale) ? undefined : previous
        return [[reader.read(before, input, view).doc, reader.read(current, input, view).doc] as const]
      })
    }
    const experiments = new Map<string, DocId>()
    for (const binding of contentViews(baseline ? 'all-locales' : 'localized').flatMap(([before, after]) => changesOne(before, after))) {
      const experiment = await runningContentExperiment(executor, binding)
      if (experiment) experiments.set(String(experiment.id), experiment.id)
    }
    const page = options?.pages?.collections.find(entry => entry.slug === collection.slug)
    if (page?.contentOf) {
      const input: PlacementInput = baseline || req.locale === 'all' ? 'all-locales' : 'localized'
      const paths = new Set<string>()
      for (const [before, after] of contentViews(input)) {
        if (isDeepStrictEqual(comparableContent(before ? page.contentOf(before) : undefined), comparableContent(after ? page.contentOf(after) : undefined))) continue
        for (const doc of [before, after]) {
          const path = doc ? page.pathOf(doc) : null
          if (path !== null) paths.add(normalisePath(path))
        }
      }
      if (paths.size) for (const id of await pageContentBindings(executor, collection.slug, sortLockKeys([...paths]), localizedStatus)) experiments.set(String(id), id)
    }
    // Successful audit locks persist until commit; acquire multiple E locks in order.
    for (const key of sortLockKeys([...experiments.keys()])) {
      const experimentId = experiments.get(key)!
      await withTransition(req, { experimentId, bump: false, audit: true }, async ({ exec }) => {
        // Keep the recheck and append on the executor. A failed nested Local API
        // call would kill the host transaction before the savepoint could recover.
        const experiment = await runningContentExperiment(exec, { field: 'id', value: experimentId })
        if (!experiment) return
        await appendContentChange(exec, { experimentId, phase: experiment.phase,
          entry: { at: new Date().toISOString(), doc: { collection: collection.slug, id: doc.id }, by: req.user?.id ?? null },
        })
      })
    }
  })
  if (!audit.ok) throw audit.error
}
