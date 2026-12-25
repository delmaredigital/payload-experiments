import { savedCohortSources } from '../endpoints/cohortSources.js'
import { readPauseAttributions } from '../endpoints/pausedBy.js'
import { isCohortRule, readCohortRule } from '../cohorts/rule.js'
import { cohortRuleSummary } from '../testSurface/copy/cohorts.js'
import { loadCohortFacts } from '../cohorts/readinessData.js'
import { findDraftPageByPath } from './pageAddress.js'
import { nestedPlacementNames, nameNestedPlacements } from './nestedPlacementNames.js'
import { placementReader } from '../blocks/placementLocale.js'
import { BLOCK_SLOTS } from '../blocks/model.js'
import { placementLanguageNames, placementLanguages } from '../blocks/placementLanguages.js'
import { goalContent, OUTSIDE_GOAL } from '../goals/fairness.js'
import { browserWritableMetric } from '../events/writable.js'
import { placementInteractions, placementPaths, uniquePlacementDocs } from './placementInteractions.js'
import { Forbidden, NotFound, type PayloadRequest } from 'payload'
import { normalisePath } from '../runtime/normalisePath.js'
import { resolvePageCollection } from './pageCollection.js'
import { identicalPageVersions } from './pageVersions.js'
import { safeError } from '../log.js'
import { powerMetricWeeks } from '@delmaredigital/experiments-stats'
import type { PowerMetricParams, PowerWeeksInput, PowerWeeksResult } from '@delmaredigital/experiments-stats'
import type { DocId, MetricSource, ResolvedOptions, UnitType } from '../types/contracts.js'
import type { PreflightResult } from '../types/endpoints.js'
import { activeWeek } from '../schedule/activeTime.js'
import { checkStart, pageTargetPaths, relationshipId } from './checkStart.js'
import type { CheckStartInput, PlacementFailure, StartExperiment, StartMetric } from './checkStart.js'
import { flagPlacements, scanBlockPlacements, type BlockPlacement } from './placements.js'
import { routedPageTests } from '../db/pageOccupancy.js'
import { pooledExecutor, txExecutor } from '../db/executor.js'
import { findStartDocuments, readStartPeers, readStartState } from './startReads.js'
import { occupancyDetail, overlapsClaim } from '../db/occupancy.js'
import { currentRoundTiming } from '../db/snapshots.js'
import { publicRoundTiming } from '../schedule/roundTime.js'
import { claimRange } from '../schedule/ranges.js'

export interface PreflightDependencies {
  now?: Date
  estimate?: (input: PowerWeeksInput) => PowerWeeksResult | Promise<PowerWeeksResult>
}
const failureDetail = (cause: unknown): PlacementFailure => {
  const name = cause instanceof Error ? cause.name : undefined
  return cause instanceof Forbidden || name === 'Forbidden' ? 'forbidden'
    : cause instanceof NotFound || name === 'NotFound' ? 'not-found' : 'placements-failed'
}

/** Read-only inputs shared with Start's pre-transaction checks. Start must re-read
 * the document and lock-sensitive facts inside its transition (CORE-10b).
 */
export async function readStartInputExperiment(req: PayloadRequest, experimentId: DocId, system = false): Promise<StartExperiment | null> {
  const found = await findStartDocuments(req, { collection: 'xp-experiments', depth: 0, limit: 1, where: { id: { equals: experimentId } } }, system)
  return (found.docs[0] as unknown as StartExperiment | undefined) ?? null
}

export async function loadStartInputs<TUser extends { id: DocId }>(req: PayloadRequest, options: ResolvedOptions<TUser>, experimentId: DocId, system = false): Promise<CheckStartInput | null> {
  const experiment = await readStartInputExperiment(req, experimentId, system)
  if (!experiment) return null
  return (await loadStartInputsBatch(req, options, [experiment], false, system)).get(String(experiment.id)) ?? null
}

/** Occupancy from the arms the runtime routes on (frozen rounds), shared by preflight and
 * Start's locked recheck. Raw SQL on the request's transaction when there is one. */
export async function loadPageTestsInUse(req: PayloadRequest) {
  return routedPageTests(await req.transactionID != null ? txExecutor(req) : pooledExecutor(req.payload))
}

/** Page targets no registered collection reports as published. A lookup that throws counts as
 * unpublished (logged) unless propagateErrors is requested by decide. Start calls it again under its page-path locks on a detached request. */
export async function unpublishedPageTargets<TUser extends { id: DocId }>(req: PayloadRequest, options: ResolvedOptions<TUser>,
  experiment: Pick<StartExperiment, 'id' | 'arms' | 'pageCollection'>, propagateErrors = false): Promise<string[]> {
  const resolved = await resolvePageCollection(req, options, experiment, propagateErrors)
  const collections = resolved ? [resolved] : []
  const targets = await Promise.all(experiment.arms.filter(arm => arm.kind !== 'holdout' && arm.pageTarget?.trim()).map(async arm => {
    for (const collection of collections) {
      try {
        const page = await collection.findByPath(arm.pageTarget!, req)
        if (page?.published === true) return null
      } catch (cause) {
        if (propagateErrors) throw cause
        req.payload.logger.error({ err: safeError(cause), experimentId: experiment.id, collection: collection.slug, id: arm.pageTarget }, 'Experiment page lookup failed')
      }
    }
    return arm.pageTarget!
  }))
  return targets.filter((target): target is string => target !== null)
}

const metricIds = (experiment: StartExperiment) => [experiment.metrics?.primary, ...experiment.metrics?.secondary ?? [], ...experiment.metrics?.guardrails ?? []]
  .map(relationshipId).filter((id): id is DocId => id !== undefined)

/** Shared, request-scoped reads for summary; a failed row is null in tolerant mode.
 * Preflight/Start use the same builder and retain their throwing read behaviour.
 */
export async function loadStartInputsBatch<TUser extends { id: DocId }>(req: PayloadRequest, options: ResolvedOptions<TUser>, experiments: StartExperiment[], tolerateErrors = false, system = false, { checkOccupancy = true, now = new Date(), readCohorts = true } = {}): Promise<Map<string, CheckStartInput | null>> {
  const ids = [...new Set(experiments.flatMap(metricIds))]
  const metrics = (async () => {
    if (!ids.length) return [] as StartMetric[]
    const result = await findStartDocuments(req, { collection: 'xp-metrics', depth: 0, pagination: false, limit: ids.length, where: { id: { in: ids } } }, system)
    return result.docs as unknown as StartMetric[]
  })()
  const blockSlugs = new Set(experiments.filter(e => e.kind === 'block').map(e => e.slug))
  // Lazy promises prevent unhandled rejections and share failed reads as well as successful ones.
  let pageTestsInUse: ReturnType<typeof loadPageTestsInUse> | undefined
  let blocks: ReturnType<typeof scanBlockPlacements> | undefined
  let nestedNames: Promise<Map<string, string>> | undefined
  let state: Promise<Record<string, { params: Record<string, unknown> }> | undefined> | undefined
  const busyPoints = new Map<string, ReturnType<typeof readStartPeers>>()
  const layerPeers = new Map<string, ReturnType<typeof readStartPeers>>()
  const layers = new Map<string, Promise<UnitType | undefined>>()
  const inputs = new Map<string, CheckStartInput | null>()
  for (const experiment of experiments) {
    try {
      const ownIds = new Set(metricIds(experiment).map(String))
      const claim = claimRange({ startedAt: now, schedule: experiment.schedule })
      const localization = req.payload.config.localization
      const input: CheckStartInput = { placementLocaleCodes: localization ? localization.localeCodes : undefined,
        placementLocale: req.locale ?? undefined, placementDefaultLocale: localization ? localization.defaultLocale : undefined,
        experiment, metrics: (await metrics).filter(metric => ownIds.has(String(metric.id))), metricSources: options.metricSources, flagPoints: options.flagPoints, attributeKeys: options.attributeKeys }
      if (readCohorts && experiment.targeting?.some(isCohortRule)) {
        input.cohortFacts = await loadCohortFacts(req, pooledExecutor(req.payload), experiment, options, system, now)
      }
      const placementFailure = (cause: unknown): PlacementFailure => {
        const collection = experiment.flagPoint ?? 'xp-experiments'
        req.payload.logger.error({ err: safeError(cause), experimentId: experiment.id, collection, id: experiment.id }, 'Experiment placement lookup failed')
        return failureDetail(cause)
      }
      if (experiment.kind === 'page') {
        if (checkOccupancy) {
          pageTestsInUse ??= loadPageTestsInUse(req)
          const paths = new Set(pageTargetPaths(experiment.arms))
          const peers = (await pageTestsInUse).filter(peer => String(peer.id) !== String(experiment.id) && overlapsClaim(peer, claim))
          input.pageTestsInUse = peers
          const peer = peers.find(row => pageTargetPaths(row.arms).some(path => paths.has(path)))
          if (peer?.name) input.pageOccupancy = occupancyDetail(peer, 'page')
        }
        input.pageTargetsUnchecked = options.pages === undefined
        input.unknownPageCollection = Boolean(experiment.pageCollection && !options.pages?.collections.some(entry => entry.slug === experiment.pageCollection))
        if (options.pages) {
          input.unpublishedPageTargets = await unpublishedPageTargets(req, options, experiment)
          if (options.pages.collections.some(entry => entry.contentOf)) input.identicalVersions = await identicalPageVersions(req, await resolvePageCollection(req, options, experiment), experiment.arms)
        }
      }
      if (experiment.kind === 'block') {
        try {
          blocks ??= scanBlockPlacements(req, { slugs: blockSlugs, compareVersions: true, puckCollections: options.puck?.collections ?? [], blocksCollections: options.blocks?.collections ?? [], system })
          input.placements = (await blocks).get(experiment.slug) ?? []
          if (input.placements.some(p => p.nestedTests?.length)) {
            nestedNames ??= nestedPlacementNames(req, [...(await blocks).values()].flat(), system)
            input.placements = nameNestedPlacements(input.placements, await nestedNames)
          }
        } catch (cause) { input.placementError = placementFailure(cause) }
      }
      if (experiment.kind === 'flag') {
        const point = options.flagPoints?.find(point => point.id === experiment.flagPoint)
        if (point) {
          state ??= (async () => {
            try {
              const doc = await readStartState(req, system)
              return doc.flagDefaults as Record<string, { params: Record<string, unknown> }> | undefined
            } catch (cause) {
              const error = cause as { status?: unknown; name?: unknown } | null
              if (error?.status !== 403 && error?.name !== 'Forbidden') throw cause
              // Match the existing preflight fallback when the global is access-filtered.
              return undefined
            }
          })()
          const defaults = await state
          experiment.arms = experiment.arms.map(arm => arm.kind === 'control' ? { ...arm, params: defaults?.[point.id]?.params ?? point.defaultParams } : arm)
        }
        if (point?.placements) {
          try {
            const placements = await flagPlacements(options, experiment, req)
            if (Array.isArray(placements) && placements.every(p => p && typeof p === 'object' && typeof p.arm === 'string')) input.flagPlacements = placements
            else input.flagPlacementError = placementFailure(new Error('Invalid placement result'))
          } catch (cause) { input.flagPlacementError = placementFailure(cause) }
        }
        if (checkOccupancy && experiment.flagPoint) {
          const key = experiment.flagPoint
          if (!busyPoints.has(key)) busyPoints.set(key, readStartPeers(req, { flagPoint: { equals: key } }, system))
          const peer = (await busyPoints.get(key)!).find(doc => String(doc.id) !== String(experiment.id) && overlapsClaim(doc, claim))
          input.flagPointBusy = Boolean(peer)
          if (peer?.name) input.flagOccupancy = occupancyDetail(peer, 'setting')
        }
      }
      const layerId = relationshipId(experiment.layer)
      if (layerId !== undefined) {
        const key = String(layerId)
        if (!layers.has(key)) layers.set(key, (async () => {
          const result = await findStartDocuments(req, { collection: 'xp-layers', depth: 0, limit: 1, where: { id: { equals: layerId } } }, system)
          return result.docs[0]?.unitType as UnitType | undefined
        })())
        const unitType = await layers.get(key)!
        if (unitType && checkOccupancy && !layerPeers.has(key)) layerPeers.set(key, readStartPeers(req, { layer: { equals: layerId } }, system))
        const peers = (await layerPeers.get(key))?.filter(peer => String(peer.id) !== String(experiment.id) && overlapsClaim(peer, claim)) ?? []
        const usedSlices = peers.flatMap(peer => peer.layerSlices ?? [])
        const occupyingPeer = peers.find(peer => peer.layerSlices?.length)
        if (occupyingPeer?.name && 100 - new Set(usedSlices).size < experiment.allocation) {
          input.layerOccupancy = occupancyDetail(occupyingPeer, 'traffic group')
        }
        input.layer = unitType ? { unitType, usedSlices } : null
      }
      if ((experiment.kind === 'page' || experiment.kind === 'block') && options.pages?.collections.length) {
        const paths = experiment.kind === 'page' ? experiment.arms.flatMap(a => typeof a.pageTarget === 'string' ? [a.pageTarget] : []) : await placementPaths(req, options, uniquePlacementDocs(input.placements ?? []))
        input.interactions = await placementInteractions(req, await req.transactionID != null ? txExecutor(req) : pooledExecutor(req.payload), options, experiment, paths.map(normalisePath), system)
      }
      if (input.metrics.some(metric => metric.source.startsWith('click:'))) input.goalContent = await goalContent(req, options, experiment, input.placements ? uniquePlacementDocs(input.placements.filter(placement => placement.published)) : undefined)
      inputs.set(String(experiment.id), input)
    } catch (cause) {
      if (!tolerateErrors) throw cause
      inputs.set(String(experiment.id), null)
    }
  }
  return inputs
}

// Bound each optional host preview lookup so it cannot indefinitely hold preflight open.
const PREVIEW_URL_TIMEOUT_MS = 2000
// Resolve host preview lookups in a bounded pool instead of launching one per slot.
const PREVIEW_URL_CONCURRENCY = 8

async function placementUrls<TUser extends { id: DocId }>(options: ResolvedOptions<TUser>, placement: BlockPlacement, pendingPreviews: { count: number }, onFailure: (cause: unknown, placement: BlockPlacement) => void,
  previews: Map<string, Promise<string | undefined>>): Promise<Pick<PreflightResult['placements'][number], 'url' | 'editorUrl'>> {
  const result: Pick<PreflightResult['placements'][number], 'url' | 'editorUrl'> = {}
  const { collection, id, published } = placement
  // One host lookup per page version: several slots on a page share it.
  const key = JSON.stringify([collection, String(id), published, ...(placement.locale ? [placement.locale] : [])])
  let preview = previews.get(key)
  if (!preview) previews.set(key, preview = previewLookup(options, placement, pendingPreviews, onFailure))
  const url = await preview
  if (url !== undefined) result.url = url
  try {
    const url = options.admin?.editorUrl?.({ collection, id, draft: !published, editor: placement.editor ?? 'puck', doc: placement.doc })
    if (typeof url === 'string') result.editorUrl = url
  } catch { /* Keep the client's default editor link available. */ }
  return result
}

async function previewLookup<TUser extends { id: DocId }>(options: ResolvedOptions<TUser>, placement: BlockPlacement, pendingPreviews: { count: number }, onFailure: (cause: unknown, placement: BlockPlacement) => void): Promise<string | undefined> {
  const { collection, id, title, published, slug } = placement
  const previewUrl = options.admin?.previewUrl
  let found: string | undefined
  if (previewUrl) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      if (pendingPreviews.count >= PREVIEW_URL_CONCURRENCY) throw new Error('Preview URL lookups at capacity')
      pendingPreviews.count++
      // A timeout cannot cancel host work: retain its permit until that work settles.
      const lookup = Promise.resolve()
        .then(() => previewUrl({ collection, id, title, published, ...(slug !== undefined ? { slug } : {}) }))
        .finally(() => { pendingPreviews.count-- })
      const url = await Promise.race([
        lookup,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Preview URL lookup timed out')), PREVIEW_URL_TIMEOUT_MS) }),
      ])
      if (typeof url === 'string') found = url
      else if (url !== null && url !== undefined) throw new TypeError('Invalid preview URL result')
    } catch (cause) { onFailure(cause, placement) }
    finally { clearTimeout(timer) }
  }
  return found
}

async function primaryHistory(source: MetricSource | undefined, now: Date) {
  if (!source) return null
  const from = new Date(now.getTime() - 28 * 86400000)
  try {
    const rows = await source.query({ from, to: now })
    const units = new Map<string, number>()
    const dailyUnits = new Set<string>()
    for (const row of rows) {
      if (!Number.isFinite(row.value) || !Number.isFinite(new Date(row.ts).getTime())) return null
      if (new Date(row.ts) < from || new Date(row.ts) >= now) continue
      units.set(row.unitId, (units.get(row.unitId) ?? 0) + row.value)
      dailyUnits.add(JSON.stringify([new Date(row.ts).toISOString().slice(0, 10), row.unitId]))
    }
    return { values: [...units.values()], dailyConverters: dailyUnits.size }
  } catch { return null }
}

export async function preflightData<TUser extends { id: DocId }>(req: PayloadRequest, { experimentId, options, placementLocale, viewingReq = req, seenPause }: {
  experimentId: DocId; options: ResolvedOptions<TUser>; placementLocale?: string; viewingReq?: PayloadRequest; seenPause?: string | null
}, { now = new Date(), estimate = powerMetricWeeks }: PreflightDependencies = {}): Promise<PreflightResult | null> {
  const experiment = await readStartInputExperiment(req, experimentId)
  const input = experiment && (await loadStartInputsBatch(req, options, [experiment], false, false, { now })).get(String(experiment.id))
  if (!input) return null
  // Advisory title selection never changes the request used by scans or host adapters.
  if (placementLocale !== undefined) input.placementLocale = placementLocale
  const { experiment: e } = input
  const primaryId = relationshipId(e.metrics?.primary)
  const metric = input.metrics.find(metric => String(metric.id) === String(primaryId))
  const source = options.metricSources?.find(source => source.id === metric?.source)
  const historical = await primaryHistory(source, now)
  const history = historical?.values ?? null
  const reach = e.analysis?.reachPerDay
  const trafficPerDay = typeof reach === 'number' && Number.isFinite(reach) && reach > 0 ? reach : null
  const value = history === null ? null : source?.kind === 'binomial'
    ? trafficPerDay === null ? null : historical!.dailyConverters / 28 / trafficPerDay
    : history.length ? history.reduce((sum, value) => sum + value, 0) / history.length : 0
  // A rate of 1 or more means reachPerDay is below the converters; no honest baseline then.
  const baseline: PreflightResult['baseline'] = primaryId === undefined || value === null || source?.kind === 'binomial' && value >= 1 ? null : { metricId: primaryId, value, days: 28 }
  let power: PreflightResult['estimate'] = null
  if (trafficPerDay !== null && baseline && source && history) {
    const week = activeWeek(e.schedule?.windows ?? [])
    const compared = e.arms.filter(arm => arm.kind !== 'holdout')
    const control = compared.find(arm => arm.kind === 'control')
    const variant = compared.find(arm => arm.kind === 'variant')
    const planned = 14
    const enrolledPerWeek = trafficPerDay / 24 * week.hours * e.allocation / 100
    const enrolledPerActiveDay = enrolledPerWeek / week.days
    const pairShare = ((control?.weight ?? 0) + (variant?.weight ?? 0)) / 100
    const tuning = enrolledPerActiveDay * planned * pairShare
    // Power's equal-arm model uses the smallest compared arm, so unequal weights
    // and holdout traffic never overstate the information in a comparison.
    const usersPerWeek = enrolledPerWeek * Math.min(...compared.map(arm => arm.weight / 100)) * compared.length
    const n = Math.max(trafficPerDay * 28, history.length)
    const mean = history.reduce((sum, value) => sum + value, 0) / n
    const variance = history.reduce((sum, value) => sum + value * value, 0) / n - mean * mean
    const conversionRate = baseline.value
    // v1 planning assumption: 10% relative lift at 80% power, alpha fixed at 5%.
    const params: PowerMetricParams = source.kind === 'binomial'
      ? { type: 'binomial', conversionRate, effectSize: 0.1 }
      : { type: 'mean', mean, standardDeviation: Math.sqrt(Math.max(0, variance)), effectSize: 0.1 }
    if (control && variant && usersPerWeek > 0 && tuning > 0 && (source.kind !== 'binomial' || conversionRate > 0 && conversionRate < 1) && (source.kind === 'binomial' || mean > 0)) {
      try {
        const alpha = e.analysis?.method === 'bayesian' ? 0.05 : 0.05 / Math.max(1, compared.filter(arm => arm.kind === 'variant').length)
        const nWeeks = Math.ceil(90 / week.days)
        const estimateAt = (sequentialTuningParameter: number) => estimate({ metrics: { primary: params }, nVariations: compared.length, nWeeks, alpha, usersPerWeek, targetPower: 0.8,
          method: e.analysis?.method === 'bayesian' ? { type: 'bayesian' } : { type: 'frequentist', sequentialTesting: sequentialTuningParameter },
        })
        let result = await estimateAt(tuning)
        let weeks = result.sampleSizeAndRuntime.primary?.weeks ?? result.weekThreshold ?? nWeeks
        const plannedDurationDays = Math.ceil(weeks * week.days)
        const sequentialTuningParameter = enrolledPerActiveDay * plannedDurationDays * pairShare
        // Re-evaluate using exactly the power-derived duration and tuning Apply will save.
        result = await estimateAt(sequentialTuningParameter)
        weeks = result.sampleSizeAndRuntime.primary?.weeks ?? result.weekThreshold ?? nWeeks
        power = { weeks, plannedDurationDays, sequentialTuningParameter,
          feasible: Number.isFinite(weeks) && weeks * week.days <= 90 && result.sampleSizeAndRuntime.primary !== undefined }
      } catch { /* An unavailable power estimate must not prevent Review. */ }
    }
  }
  const requiredSlots = e.arms.flatMap(arm => arm.kind === 'holdout' || arm.key === 'holdout' ? [] : [arm.key])
  const blocks = input.placements ?? []
  let placements: PreflightResult['placements'] = new Array(blocks.length)
  let nextPlacement = 0
  const pendingPreviews = { count: 0 }
  const previews = new Map<string, Promise<string | undefined>>()
  let loggedPreviewFailure = false
  const onPreviewFailure = (cause: unknown, placement: BlockPlacement) => {
    if (loggedPreviewFailure) return
    loggedPreviewFailure = true
    req.payload.logger.warn({ err: safeError(cause), experimentId: e.id, collection: placement.collection, id: placement.id }, 'Experiment preview URL lookup failed')
  }
  await Promise.all(Array.from({ length: Math.min(PREVIEW_URL_CONCURRENCY, blocks.length) }, async () => {
    while (nextPlacement < blocks.length) {
      const index = nextPlacement++
      const placement = blocks[index]!
      placements[index] = {
        collection: placement.collection, id: placement.id, title: placement.title, slots: placement.slots,
        ...await placementUrls(options, placement, pendingPreviews, onPreviewFailure, previews),
        ok: requiredSlots.every(slot => slot && placement.slots[slot] > 0),
        detail: placement.published ? 'Published' : 'Draft',
      }
    }
  }))
  let contentLocales: PreflightResult['contentLocales']
  if (blocks.some(placement => placement.locale)) {
    const { placementLocale, placementDefaultLocale, placementLocaleCodes } = input
    const selected = placementLocale && placementLocaleCodes?.includes(placementLocale) ? placementLocale : placementDefaultLocale
    if (selected && placementLocaleCodes) {
      const labels = placementLanguageNames(req, placementLocaleCodes)
      contentLocales = { selected, labels: Object.fromEntries(placementLocaleCodes.map((code, index) => [code, labels[index] ?? code])) }
    }
    // Summarize occurrences within one language and publication state first.
    // Combine languages only when the complete displayed row agrees.
    const languageRows = new Map<string, number[]>()
    blocks.forEach((placement, index) => {
      const key = JSON.stringify([placement.collection, String(placement.id), placement.published, placement.locale])
      const group = languageRows.get(key) ?? []; group.push(index); languageRows.set(key, group)
    })
    const groups = new Map<string, { row: PreflightResult['placements'][number]; codes: string[] }>()
    for (const indices of languageRows.values()) {
      const rows = indices.map(index => placements[index]!), first = rows[0]!
      const slots = Object.fromEntries(BLOCK_SLOTS.map(slot => [slot, Math.min(...rows.map(row => row.slots![slot]))])) as BlockPlacement['slots']
      const partlyFilledSlots = first.detail === 'Draft' ? BLOCK_SLOTS.filter(slot => slots[slot] === 0 && rows.some(row => row.slots![slot] > 0)) : []
      const row = { ...first, slotCount: rows.length, ok: rows.every(row => row.ok), slots, ...(partlyFilledSlots.length ? { partlyFilledSlots } : {}) }
      const key = JSON.stringify(row)
      const group = groups.get(key) ?? { row, codes: [] }
      const locale = blocks[indices[0]!]!.locale
      if (locale) group.codes.push(locale)
      groups.set(key, group)
    }
    placements = [...groups.values()].map(({ row, codes }) => ({ ...row, ...placementLanguages(req, codes), ...(codes.length ? { localeCodes: codes } : {}) }))
  }
  for (const placement of input.flagPlacements ?? []) placements.push({ collection: e.flagPoint ?? '', id: placement.arm, title: placement.arm, ok: placement.ok, ...(placement.detail ? { detail: placement.detail } : {}) })
  const pagePlacements: NonNullable<PreflightResult['pagePlacements']> = []
  if (e.kind === 'page') {
    const collection = await resolvePageCollection(req, options, e)
    for (const arm of e.arms.filter(arm => arm.kind !== 'holdout')) {
      const path = arm.pageTarget ?? ''
      let page = null
      let doc
      try {
        page = path && collection ? await collection.findByPath(path, req) : null
        if (path && collection && !page) {
          doc = await findDraftPageByPath(req, collection, path)
          if (doc) page = { id: doc.id, published: false }
        }
      }
      catch (cause) { onPreviewFailure(cause, { collection: collection!.slug, id: path, title: path, published: false, slots: { control: 0, variantA: 0, variantB: 0, variantC: 0 } }) }
      if (!page || !collection) { pagePlacements.push({ arm: arm.key, path, published: false, id: null, ...(collection ? { collection: collection.slug } : {}) }); continue }
      try { doc ??= await req.payload.findByID({ collection: collection.slug, id: page.id, req, overrideAccess: false, depth: 0, draft: !page.published }) }
      catch (cause) {
        onPreviewFailure(cause, { collection: collection.slug, id: page.id, title: path, published: false, slots: { control: 0, variantA: 0, variantB: 0, variantC: 0 } })
        pagePlacements.push({ arm: arm.key, path, collection: collection.slug, published: false, id: null })
        continue
      }
      doc = placementReader(req, collection.slug, options).read(doc, req.locale === 'all' ? 'all-locales' : 'localized').doc!
      const titleField = req.payload.config.collections?.find(entry => entry.slug === collection.slug)?.admin.useAsTitle ?? 'title'
      const placement: BlockPlacement = { collection: collection.slug, id: page.id, title: String(doc[titleField] ?? doc.id), published: page.published,
        ...(page.published && typeof doc.slug === 'string' ? { slug: doc.slug } : {}), slots: { control: 0, variantA: 0, variantB: 0, variantC: 0 }, editor: 'page', doc }
      pagePlacements.push({ arm: arm.key, path, collection: collection.slug, id: page.id, title: placement.title, published: placement.published,
        ...(placement.slug ? { slug: placement.slug } : {}), ...await placementUrls(options, placement, pendingPreviews, onPreviewFailure, previews) })
    }
  }
  const cohortSummaries = (e.targeting ?? []).flatMap((row, index) => {
    const rule = readCohortRule(row)
    const fact = input.cohortFacts?.rules.get(index)
    if (!rule || !fact?.source) return []
    const phase = fact.source.phase
    const goal = phase.metricDefinitions?.find(definition => String(definition.metricId) === rule.goal?.metricId)?.name
    const summary = cohortRuleSummary(rule, { experiment: fact.sourceName,
      arms: Object.fromEntries(phase.arms.map(arm => [arm.key, arm.label])), goal })
    return [{ rule, summary }]
  })
  const sourceIds = [...new Set((e.targeting ?? []).flatMap(row => {
    const rule = readCohortRule(row)
    return rule ? [rule.experiment] : []
  }))].filter(id => id !== String(e.id))
  const cohortSources = sourceIds.length ? await savedCohortSources(req, options, sourceIds) : []
  const [timing] = e.status === 'paused' ? await currentRoundTiming(pooledExecutor(req.payload), [e.id]) : []
  const pausedAt = e.status === 'paused' ? e.pausedAt ?? null : undefined
  const pauseLookupSkipped = pausedAt !== undefined && seenPause === (pausedAt ?? '')
  const pauseAttribution = pausedAt !== undefined && !pauseLookupSkipped
    ? (await readPauseAttributions(viewingReq, [e])).get(String(e.id)) : undefined
  return {
    ...(cohortSources.length ? { cohortSources } : {}),
    ...(cohortSummaries.length ? { cohortSummaries } : {}),
    document: { status: e.status, phase: e.phase, updatedAt: e.updatedAt, ...(pausedAt === undefined ? {} : { pausedAt }) },
    ...(pauseAttribution ? { pauseAttribution } : {}),
    ...(pauseLookupSkipped ? { pauseLookupSkipped: true } : {}),
    ...(timing && Number(timing.phase) === e.phase ? { timing: publicRoundTiming(timing) } : {}),
    checks: checkStart(input),
    ...(e.schedule?.windows?.length && (e.schedule.timeZone || options.timeZone)
      ? { scheduleTimeZone: e.schedule.timeZone || options.timeZone } : {}),
    ...(metric && browserWritableMetric(metric.source, options) ? { browserWritablePrimaryId: metric.id, ...(metric.source.startsWith('click:') ? { browserWritablePrimaryClick: true as const } : {}) } : {}),
    ...(input.goalContent ? { goalNotes: input.metrics.filter(m => m.source.startsWith('click:') && input.goalContent && !input.goalContent.skipped && !input.goalContent.unchecked.length && !input.goalContent.keys.some(k => `click:${k.key}` === m.source)).map(m => ({ metricId: m.id, message: OUTSIDE_GOAL(m.name, e.kind, e.status === 'draft' || e.status === 'stopped') })) } : {}),
    placements, ...(contentLocales ? { contentLocales } : {}), ...(e.kind === 'page' ? { pagePlacements } : {}), baseline, trafficPerDay, estimate: power,
  }
}
