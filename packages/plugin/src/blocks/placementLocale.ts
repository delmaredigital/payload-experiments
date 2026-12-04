import { sanitizeFallbackLocale, type Field, type PayloadRequest, type SanitizedConfig, type SanitizedCollectionConfig } from 'payload'
import { fieldShouldBeLocalized, flattenTopLevelFields } from 'payload/shared'
import { documentEditor, puckCollections } from '../options.js'
import { placementSlugs } from './bindings.js'
import { contentBlocks, hasLocalizedFields } from '../transitions/contentFields.js'
import { isObject } from './model.js'
import type { DocId, ResolvedOptions } from '../types/contracts.js'
import { isPublicationStatus, payloadPublishesAllByDefault, publicationStatusInLocale, publishedInLocale, usesLocalizedPublication, type PublicationStatus } from './placementPublication.js'
import { usesRelationalBlocks } from '../db/adapter.js'

export type PlacementInput = 'all-locales' | 'localized'

type TransformOptions = { keep?: ReadonlySet<string>; omitEmptyBlocks?: boolean }
type Transform = (data: Record<string, unknown>, write?: boolean, previous?: Record<string, unknown>, options?: TransformOptions) => Record<string, unknown>
const identity: Transform = data => data
// Sanitized schemas are immutable. Weak ownership keeps separate Payload configs
// (and test harnesses) isolated; locale transforms survive individual readers/saves.
const localeTransforms = new WeakMap<SanitizedConfig, WeakMap<SanitizedCollectionConfig, { fields: Field[]; transforms: Map<string, Transform> }>>()

/** Compile only schema-marked localized branches. Opaque field values are never traversed.
 * Copy ancestors only when a localized descendant changes; ordinary branches retain identity.
 */
function localeTransform(payloadConfig: SanitizedConfig, collection: string, locale: string, fallback: import('payload').TypedFallbackLocale) {
  const config = payloadConfig.collections?.find(entry => entry.slug === collection)
  if (!payloadConfig.localization || !config) return identity
  let collections = localeTransforms.get(payloadConfig)
  if (!collections) localeTransforms.set(payloadConfig, collections = new WeakMap())
  let cached = collections.get(config)
  if (!cached || cached.fields !== config.fields) collections.set(config, cached = { fields: config.fields, transforms: new Map() })
  const key = JSON.stringify([locale, fallback])
  const existing = cached.transforms.get(key)
  if (existing) return existing
  const blocks = payloadConfig.blocks ?? []
  const compiled = new Map<Field[], Transform>()
  function compile(fields: Field[], parentIsLocalized = false): Transform {
    if (parentIsLocalized) return data => data
    const cached = compiled.get(fields)
    if (cached) return cached
    let project: Transform
    const transform: Transform = (data, write, previous, options) => project(data, write, previous, options)
    compiled.set(fields, transform)
    const steps = flattenTopLevelFields(fields).flatMap(field => {
      if (!('name' in field) || !field.name) return []
      const name = field.name
      const localized = fieldShouldBeLocalized({ field, parentIsLocalized })
      const parent = parentIsLocalized || localized
      const children = 'fields' in field && hasLocalizedFields(field.fields, payloadConfig) && ['group', 'array', 'tab'].includes(field.type) ? compile(field.fields, parent) : undefined
      const variants = field.type === 'blocks' ? new Map([...(field.blocks ?? []), ...(field.blockReferences ?? [])].flatMap(ref => {
        const block = typeof ref === 'string' ? blocks.find(block => block.slug === ref) : ref
        return block && hasLocalizedFields(block.fields, payloadConfig) ? [[block.slug, compile(block.fields, parent)] as const] : []
      })) : undefined
      if (!localized && !children && !variants) return []
      return [(data: Record<string, unknown>, write: boolean, previous?: Record<string, unknown>, options?: TransformOptions) => {
        if (!(name in data)) return data
        let value = data[name]
        const prior = previous?.[name]
        const keep = options?.keep
        if (localized && keep) {
          if (isObject(value)) value = Object.fromEntries(Object.entries(value).filter(([code]) => keep.has(code)))
        } else if (localized && write) {
          const existing = isObject(prior) ? prior : {}
          // Relational blocks have no stored locale value when there are no
          // rows. The visitor will see fallback content in that locale.
          const storedValue = (input: unknown) => options?.omitEmptyBlocks && field.type === 'blocks' && Array.isArray(input) && input.length === 0 ? undefined : input
          if (locale !== 'all') value = { ...existing, [locale]: storedValue(value) }
          else if (payloadPublishesAllByDefault) value = { ...existing, ...Object.fromEntries(Object.entries(isObject(value) ? value : {}).map(([code, input]) => [code, storedValue(input)])) }
          else if (Object.keys(existing).length) value = existing
        }
        else {
          if (localized) {
            const values = isObject(value) ? value : {}
            value = values[locale]
            if (fallback && fallback !== locale && (value == null || (field.type === 'text' || field.type === 'textarea') && value === '')) {
              for (const code of Array.isArray(fallback) ? fallback : [fallback]) {
                const candidate = values[code]
                if (candidate != null && candidate !== '') { value = candidate; break }
              }
            }
          }
          const visit = (row: unknown, old?: unknown) => {
            if (!isObject(row)) return row
            const transform = children ?? (variants && typeof row.blockType === 'string' ? variants.get(row.blockType) : undefined)
            return transform ? transform(row, write, isObject(old) ? old : undefined, options) : row
          }
          if (children || variants) {
            if (Array.isArray(value)) {
              const rows = value.map((row, index) => visit(row, Array.isArray(prior) ? isObject(row) && row.id != null ? prior.find(old => isObject(old) && old.id === row.id) : prior[index] : undefined))
              if (rows.some((row, index) => row !== (value as unknown[])[index])) value = rows
            } else value = visit(value, prior)
          }
        }
        return value === data[name] ? data : { ...data, [name]: value }
      }]
    })
    project = (data, write = false, previous, options) => steps.reduce((result, step) => step(result, write, previous, options), data)
    return transform
  }
  const transform = hasLocalizedFields(config.fields ?? [], payloadConfig) ? compile(config.fields ?? []) : identity
  cached.transforms.set(key, transform)
  return transform
}

export function placementLocaleContent(req: PayloadRequest, collection: string, doc: Record<string, unknown> | undefined, input: PlacementInput): Record<string, unknown> | undefined {
  return placementReader(req, collection).read(doc, input).doc
}

/** The single document → locale view → editor/placements boundary. Compiled schemas are shared per sanitized config.
 * Local API and form documents explicitly bypass all-locale projection.
 */
export function placementReader(req: PayloadRequest, collection: string, options = req.payload.config.custom?.xp as Pick<ResolvedOptions, 'puck' | 'blocks'>) {
  const views = placementLocaleViews(req, collection, options)
  const transforms = new Map<string, ReturnType<typeof localeTransform>>()
  const localizedStatus = usesLocalizedPublication(req, collection)
  return { views, documentViews: schemaLocaleViews(req, collection), isPublished(doc: Record<string, unknown> | null | undefined, view: PlacementLocaleView) {
    return !localizedStatus || publishedInLocale(doc, view.locale)
  }, read(doc: Record<string, unknown> | null | undefined, input: PlacementInput, view?: PlacementLocaleView) {
    const requested = view ?? { locale: req.locale ?? '', fallbackLocale: req.fallbackLocale ?? false }
    const selected = requested.locale === 'all' ? { ...requested, locale: req.payload.config.localization ? req.payload.config.localization.defaultLocale : '' } : requested
    let content: Record<string, unknown> | undefined, resolved = false
    const resolve = () => {
      if (resolved) return content
      resolved = true
      content = doc ?? undefined
      if (doc && input === 'all-locales' && req.payload.config.localization && selected.locale !== 'all') {
        const locale = selected.locale || req.payload.config.localization.defaultLocale
        const key = JSON.stringify([locale, selected.fallbackLocale])
        let transform = transforms.get(key)
        if (!transform) {
          transform = localeTransform(req.payload.config, collection, locale, sanitizeFallbackLocale({ fallbackLocale: selected.fallbackLocale, locale, localization: req.payload.config.localization }))
          transforms.set(key, transform)
        }
        content = transform(doc)
        // Content can fall back to another locale. Publication status cannot.
        if (localizedStatus) content = { ...content, _status: publicationStatusInLocale(doc, locale) }
      }
      return content
    }
    let editor: ReturnType<typeof documentEditor> | undefined, slugs: string[] | undefined
    return { view: selected, get doc() { return resolve() },
      get editor() { return editor ??= doc ? documentEditor(options ?? {}, collection, resolve()!) : 'page' },
      get slugs() { return slugs ??= placementSlugs(options ?? {}, collection, resolve()) },
    }
  } }
}

export function allPlacementSlugs(req: PayloadRequest, collection: string, doc: Record<string, unknown> | undefined, input: PlacementInput): string[] {
  const reader = placementReader(req, collection)
  return [...new Set(reader.views.flatMap(view => reader.isPublished(doc, view) ? reader.read(doc, input, view).slugs : []))]
}

export interface PlacementLocaleView { locale: string; fallbackLocale: import('payload').TypedFallbackLocale }
export const placementDocumentKey = (collection: string, id: DocId, view: PlacementLocaleView) => JSON.stringify([collection, String(id), view])
export type RemovedPlacementViews = Map<string, PlacementLocaleView[]>
export function localeRequest(req: PayloadRequest, view: PlacementLocaleView): PayloadRequest {
  // Fetch Request properties are prototype getters and disappear in a spread.
  // Local API setup needs headers/url; hooks also retain method and cancellation.
  return { ...req, headers: req.headers, url: req.url, method: req.method, signal: req.signal, ...view }
}
/** Audits may contain localized arm-select tags outside registered editors. */
function schemaLocaleViews(req: PayloadRequest, collection: string): PlacementLocaleView[] {
  const localization = req.payload.config.localization
  const config = req.payload.config.collections?.find(entry => entry.slug === collection)
  return localization && (usesLocalizedPublication(req, collection, config) || hasLocalizedFields(config?.fields ?? [], req.payload.config))
    ? (localization.localeCodes ?? localization.locales.map(entry => typeof entry === 'string' ? entry : entry.code)).map(locale => ({ locale, fallbackLocale: sanitizeFallbackLocale({ fallbackLocale: null, locale, localization }) }))
    : [{ locale: '', fallbackLocale: false }]
}
/** Canonical views of registered content, without multiplying nonlocalized rows. */
export function placementLocaleViews(req: PayloadRequest, collection: string, options = (req.payload.config.custom?.xp ?? {}) as Pick<ResolvedOptions, 'puck' | 'blocks'>): PlacementLocaleView[] {
  const localization = req.payload.config.localization
  const config = req.payload.config.collections?.find(entry => entry.slug === collection)
  const names = new Set([...puckCollections(options).filter(entry => entry.slug === collection).map(entry => entry.field),
    ...(options.blocks?.collections ?? []).filter(entry => entry.slug === collection).map(entry => entry.field)])
  const localized = config && hasLocalizedFields(config.fields ?? [], req.payload.config) && (Boolean(options.blocks?.collections.some(entry => entry.slug === collection && entry.appliesTo)) || flattenTopLevelFields(config.fields ?? []).some(field => 'name' in field && names.has(field.name!) && ('localized' in field && field.localized || 'fields' in field && hasLocalizedFields(field.fields, req.payload.config) || field.type === 'blocks' && hasLocalizedFields(contentBlocks(field, req.payload.config.blocks).flatMap(block => block.fields), req.payload.config))))
  return localization && (localized || usesLocalizedPublication(req, collection, config))
    ? (localization.localeCodes ?? localization.locales.map(entry => typeof entry === 'string' ? entry : entry.code)).map(locale => ({ locale, fallbackLocale: sanitizeFallbackLocale({ fallbackLocale: null, locale, localization }) }))
    : [{ locale: '', fallbackLocale: false }]
}

/** Compare every locale view: a localized edit can also change fallback
 * content in another locale. Whole-row removals replace every view with absence.
 * The incoming hook document is already flattened to the writing locale.
 */
export function removedPlacementViews(req: PayloadRequest, collection: string, before: Record<string, unknown> | undefined,
  after: Record<string, unknown>, removingPage: boolean, input: PlacementInput = 'localized'): RemovedPlacementViews {
  const result: RemovedPlacementViews = new Map()
  if (!before) return result
  const reader = placementReader(req, collection)
  const rawAfter = input === 'all-locales' ? after : mergedPlacementLocales(req, collection, before, after)
  for (const view of reader.views) {
    if (!reader.isPublished(before, view)) continue
    const previous = reader.read(before, 'all-locales', view).slugs
    const next = removingPage || !reader.isPublished(rawAfter, view) ? [] : reader.read(rawAfter, 'all-locales', view).slugs
    for (const slug of previous.filter(slug => !next.includes(slug))) result.set(slug, [...(result.get(slug) ?? []), view])
  }
  return result
}

/** Rebuild unchanged locale maps around a flattened hook write before reading each view. */
export function mergedPlacementLocales(req: PayloadRequest, collection: string, before: Record<string, unknown> | undefined,
  after: Record<string, unknown>): Record<string, unknown> {
  const localization = req.payload.config.localization
  if (!localization || req.locale === 'all') return after
  return localeTransform(req.payload.config, collection, req.locale || localization.defaultLocale, false)(after, true, before)
}

export function selectPlacementLocales(req: PayloadRequest, collection: string, doc: Record<string, unknown>, keep: ReadonlySet<string>): Record<string, unknown> {
  return localeTransform(req.payload.config, collection, '', false)(doc, false, undefined, { keep })
}

/** Predict the main row Payload will write, keeping the stored status map
 * separate from the locale-hoisted hook data and its validation locale.
 */
export function localizedPlacementAfter(req: PayloadRequest, collection: string, main: Record<string, unknown> | undefined,
  base: Record<string, unknown> | undefined, data: Record<string, unknown>, {
    status, all, restore,
  }: { status: unknown; all?: { status: PublicationStatus; locales: string[] }; restore?: boolean }): Record<string, unknown> {
  const localization = req.payload.config.localization
  if (!localization) return data
  const locale = req.locale || localization.defaultLocale
  const selected = isObject(status) ? status[locale] : status
  // V3 merges every single-locale live update with main. V4 does that on
  // publish, while unpublish uses the unmerged result of beforeChange.
  const isolatedPublish = !restore && !all && payloadPublishesAllByDefault && selected === 'published' && locale !== 'all'
  let source = !restore && !all && main && (!payloadPublishesAllByDefault || isolatedPublish) ? main : base
  const before = isObject(source?._status) ? source._status : {}
  const statuses = { ...before }
  if (isolatedPublish && main) {
    source = selectPlacementLocales(req, collection, main, new Set(Object.keys(before).filter(code => before[code] === 'published')))
  }
  if (all) for (const code of all.locales) statuses[code] = all.status
  else if (locale !== 'all' && isPublicationStatus(selected)) statuses[locale] = selected
  else if (locale === 'all' && isObject(status) && (payloadPublishesAllByDefault || !main)) Object.assign(statuses, status)
  else if (locale === 'all' && payloadPublishesAllByDefault && isPublicationStatus(status) && !Object.keys(before).length) {
    for (const code of localization.localeCodes) statuses[code] = status
  }
  const merged = localeTransform(req.payload.config, collection, locale, false)(data, true, source, { omitEmptyBlocks: usesRelationalBlocks(req.payload) })
  return { ...source, ...merged, _status: statuses }
}

/** Project host document adapters before they run. Callers own path normalization
 * and use sortLockKeys for the existing experiment → page-path lock ordering. */
export function placementDocumentPaths(req: PayloadRequest, collection: string, docs: Array<Record<string, unknown> | undefined>,
  input: PlacementInput, pathOf: (doc: Record<string, unknown>) => string | null): string[] {
  const reader = placementReader(req, collection)
  return docs.flatMap(raw => reader.documentViews.flatMap(view => {
    if (!reader.isPublished(raw, view)) return []
    const doc = reader.read(raw, input, view).doc
    const path = doc ? pathOf(doc) : null
    return path === null ? [] : [path]
  }))
}
