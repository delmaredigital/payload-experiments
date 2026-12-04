import { checkCohorts, type CohortFacts, type CohortReadinessCode } from '../cohorts/readiness.js'
import type { CohortRule } from '../cohorts/rule.js'
import { placementLanguageSuffix } from '../testSurface/copy/languages.js'
import { asymmetricGoal, type GoalContent } from '../goals/fairness.js'
import { withSlotsFor } from '../arms/model.js'
import { checkArms } from '../collections/experiments/armInvariants.js'
import { normalisePath } from '../runtime/normalisePath.js'
import { isOpValid } from '../targeting/ops.js'
import type { Arm, DocId, ExperimentKind, ExposurePolicy, FlagPoint, MetricSource, ResolvedOptions, Status, TargetingRule, UnitType } from '../types/contracts.js'
import type { ArmIssueCode, OccupiedInRangeDetail, PreflightResult } from '../types/endpoints.js'
import type { BlockPlacement, FlagPlacement } from './placements.js'

export type ReadinessCode = ArmIssueCode | CohortReadinessCode
  | 'nested-tests'
  | 'goal-in-some-versions'
  | 'placement-unchecked'
  | 'invalid-status'
  | 'no-planned-duration'
  | 'no-primary-metric'
  | 'no-reach-per-day'
  | 'placement-unpublished'
  | 'duplicate-version-row'
  | 'interacting-tests'
  | 'version-identical'
  | 'version-same-address'
  | 'unknown-collection'
  | 'page-no-targets'
  | 'page-in-use'
  | 'page-target-unpublished'
  | 'page-targets-unchecked'
  | 'version-page-unavailable'
  | 'version-page-unchecked'
  | 'page-user-unit'
  | 'flag-no-point'
  | 'flag-params-invalid'
  | 'flag-point-busy'
  | 'flag-placement-missing'
  | 'no-placements'
  | 'placement-removed'
  | 'empty-slot'
  | 'make-content-unsupported'
  | 'layer-unit-mismatch'
  | 'layer-full'
  | 'unknown-metric-source'
  | 'unit-source-mismatch'
  | 'block-path-rule'
  | 'cohort-build-timeout'
  | 'undeclared-targeting-key'
  | 'invalid-targeting-rule'

export interface StartExperiment {
  id: DocId; slug: string; status: Status; kind: ExperimentKind; unitType: UnitType; phase?: number; updatedAt?: string
  pausedAt?: string | null; pausedBy?: string | null
  pageCollection?: string | null
  schedule?: { startAt?: string | null; endAt?: string | null; timeZone?: string | null; windows?: import('../schedule/types.js').ScheduleWindow[] | null } | null
  arms: Arm[]; allocation: number; exposurePolicy: ExposurePolicy; flagPoint?: string | null
  layer?: DocId | { id: DocId } | null; targeting?: Array<TargetingRule | CohortRule> | null
  metrics?: { primary?: DocId | { id: DocId } | null; secondary?: Array<DocId | { id: DocId }> | null; guardrails?: Array<DocId | { id: DocId }> | null } | null
  analysis?: { plannedDurationDays?: number | null; reachPerDay?: number | null; sequentialTuningParameter?: number | null; method?: string | null } | null
}
export interface StartMetric { id: DocId; source: string; name?: string }
export type PlacementFailure = 'placements-failed' | 'forbidden' | 'not-found'
export interface CheckStartInput {
  experiment: StartExperiment; metrics: StartMetric[]; metricSources?: Pick<MetricSource, 'id' | 'keyedBy'>[]
  flagPoints?: FlagPoint[]; placements?: BlockPlacement[]; flagPlacements?: FlagPlacement[]
  placementLocaleCodes?: readonly string[]
  placementLocale?: string
  placementDefaultLocale?: string
  placementError?: PlacementFailure; flagPlacementError?: PlacementFailure; flagPointBusy?: boolean
  flagOccupancy?: OccupiedInRangeDetail
  goalContent?: GoalContent
  interactions?: import('./placementInteractions.js').InteractionDetail[]
  unknownPageCollection?: boolean; identicalVersions?: Array<{ arm: string; path: string; collection: string; id: DocId }>
  unpublishedPageTargets?: string[]; pageTargetsUnchecked?: boolean
  pageTestsInUse?: Pick<StartExperiment, 'id' | 'arms'>[]
  pageOccupancy?: OccupiedInRangeDetail
  layerOccupancy?: OccupiedInRangeDetail
  layer?: { unitType: UnitType; usedSlices: number[] } | null
  attributeKeys?: ResolvedOptions['attributeKeys']
  cohortFacts?: CohortFacts
}
export const ARM_CHECK_ORDER: readonly ArmIssueCode[] = [
  'weights-total', 'control-count', 'control-first', 'holdout-count', 'holdout-last', 'variant-count',
  'invalid-key', 'duplicate-key', 'slot-required', 'duplicate-slot',
]
export const relationshipId = (value: DocId | { id: DocId } | null | undefined): DocId | undefined => value == null ? undefined : typeof value === 'object' ? value.id : value
/** Every path the runtime would match for these arms (pageRewrite, experimentMetadata): any string
 * pageTarget, holdout included, normalised the same way ('' is '/'). Occupancy and lock keys use this. */
export const pageTargetPaths = (arms: readonly Arm[]): string[] => [...new Set(arms
  .filter(arm => typeof arm.pageTarget === 'string')
  .map(arm => normalisePath(arm.pageTarget!)))].sort()
const placementDetail = ({ collection, id, title, locales, allLocales, locale, localeLabel }: BlockPlacement) => ({ collection, id,
  title: `${title}${placementLanguageSuffix({ allLocales, locales: locales?.length ? locales : locale ? [localeLabel ?? locale] : undefined })}` })

/** Group only the languages with this finding, independently for each page and
 * finding payload. Single-language occurrence details keep their original shape. */
function placementDetails<T extends Record<string, unknown>>(findings: Array<{ placement: BlockPlacement; detail: T }>, all: BlockPlacement[], input: Pick<CheckStartInput, 'placementLocaleCodes' | 'placementLocale' | 'placementDefaultLocale'>, { findingKey = detail => JSON.stringify(detail), includeLocaleCodes = false }: { findingKey?: (detail: T) => string; includeLocaleCodes?: boolean } = {}) {
  type Group = { placement: BlockPlacement; detail: T; languages: Map<string, string>; members: BlockPlacement[] }
  const groups = new Map<string, Group>()
  const ordered: Group[] = []
  for (const { placement, detail } of findings) {
    if (!placement.locale) { ordered.push({ placement, detail, languages: new Map(), members: [] }); continue }
    const key = JSON.stringify([placement.collection, String(placement.id), findingKey(detail)])
    let group = groups.get(key)
    if (!group) {
      group = { placement, detail, languages: new Map(), members: [] }
      groups.set(key, group)
      ordered.push(group)
    }
    group.languages.set(placement.locale, placement.localeLabel ?? placement.locale)
    group.members.push(placement)
  }
  return ordered.map(({ placement, detail, languages, members }) => {
    if (!placement.locale) return { ...placementDetail(placement), ...detail }
    const page = all.filter(other => other.collection === placement.collection && String(other.id) === String(placement.id))
    const configured = input.placementLocaleCodes ?? (page.some(other => other.allLocales) ? [...new Set(page.flatMap(other => other.locale ? [other.locale] : []))] : undefined)
    const allLocales = configured?.length && configured.every(code => languages.has(code)) ? true : undefined
    const names = [...languages.values()]
    const title = (members.find(row => row.locale === input.placementLocale)
      ?? members.find(row => row.locale === input.placementDefaultLocale) ?? placement).title
    return { ...placementDetail({ ...placement, title, locale: undefined, allLocales, locales: names }),
      ...(allLocales ? { allLocales: true as const } : { locales: names }), ...(includeLocaleCodes ? { localeCodes: [...languages.keys()] } : {}), ...detail }
  })
}
const positive = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) && value > 0

function invalidParams(arms: Arm[], point: FlagPoint): unknown[] {
  return arms.flatMap(arm => {
    // Holdouts render the control's effective defaults and have no params of their own.
    if (arm.kind === 'holdout') return []
    const params = arm.params ?? {}
    return Object.entries(point.params).flatMap(([key, field]) => {
      const value = params[key]
      const missing = value == null || value === ''
      const invalid = missing ? field.required === true
        : field.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) || field.min !== undefined && value < field.min || field.max !== undefined && value > field.max
        : field.type === 'checkbox' ? typeof value !== 'boolean'
        : field.type === 'select' ? !field.options?.some(option => option.value === value)
        : typeof value !== 'string' || field.required === true && !value.trim()
      return invalid ? [{ arm: arm.key, field: key }] : []
    })
  })
}

/** Pure Review/Start predicates in refusal order. Inapplicable checks pass. */
export function checkStart(input: CheckStartInput): PreflightResult['checks'] {
  const { experiment: e } = input
  const checks: PreflightResult['checks'] = []
  const add = (code: ReadinessCode, ok: boolean, detail?: unknown) => checks.push({ code, ok, ...(!ok && detail !== undefined ? { detail } : {}) })
  add('invalid-status', e.status === 'draft' || e.status === 'stopped')
  const issues = checkArms(e.kind === 'block' && Array.isArray(e.arms) ? withSlotsFor(e.arms, 'block') : e.arms, e.kind)
  for (const code of ARM_CHECK_ORDER) {
    const matches = issues.filter(issue => issue.code === code)
    add(code, matches.length === 0, matches)
  }
  add('no-planned-duration', positive(e.analysis?.plannedDurationDays))
  const primary = relationshipId(e.metrics?.primary)
  add('no-primary-metric', primary !== undefined && input.metrics.some(metric => String(metric.id) === String(primary)))
  add('no-reach-per-day', !['manual', 'viewport'].includes(e.exposurePolicy) || positive(e.analysis?.reachPerDay))
  add('page-no-targets', e.kind !== 'page' || e.arms.filter(arm => arm.kind !== 'holdout').every(arm => typeof arm.pageTarget === 'string' && arm.pageTarget.trim().length > 0))
  add('interacting-tests', !input.interactions?.length, input.interactions)
  add('unknown-collection', !input.unknownPageCollection)
  const addressed = new Map<string, string>()
  const duplicate = e.kind === 'page' ? e.arms.filter(arm => arm.kind !== 'holdout' && arm.pageTarget).flatMap(arm => {
    const path = normalisePath(arm.pageTarget!)
    const otherArm = addressed.get(path)
    addressed.set(path, arm.key)
    return otherArm ? [{ arm: arm.key, otherArm, path }] : []
  }) : []
  add('version-same-address', duplicate.length === 0, duplicate[0])
  for (const detail of input.identicalVersions ?? []) checks.push({ code: 'version-identical', ok: true, warning: true, detail })
  const occupiedPaths = new Set((input.pageTestsInUse ?? []).filter(other => String(other.id) !== String(e.id))
    .flatMap(other => pageTargetPaths(other.arms)))
  const sharedPaths = e.kind === 'page' ? pageTargetPaths(e.arms).filter(path => occupiedPaths.has(path)) : []
  add('page-in-use', sharedPaths.length === 0, { paths: sharedPaths, ...(input.pageOccupancy ? { occupancy: input.pageOccupancy } : {}) })
  add('page-target-unpublished', !input.unpublishedPageTargets?.length, input.unpublishedPageTargets?.[0])
  add('page-targets-unchecked', true)
  if (input.pageTargetsUnchecked) checks[checks.length - 1]!.warning = true
  add('page-user-unit', e.kind !== 'page' || e.unitType === 'visitor')
  const point = input.flagPoints?.find(point => point.id === e.flagPoint)
  add('flag-no-point', e.kind !== 'flag' || !!point)
  const params = e.kind === 'flag' && point ? invalidParams(e.arms, point) : []
  add('flag-params-invalid', params.length === 0, params)
  add('flag-point-busy', e.kind !== 'flag' || !input.flagPointBusy, input.flagOccupancy ? { occupancy: input.flagOccupancy } : undefined)
  const missing = input.flagPlacements === undefined ? [] : e.arms.filter(arm => arm.kind !== 'holdout' && !input.flagPlacements!.some(placement => placement.arm === arm.key && placement.ok))
  const failed = input.flagPlacements?.filter(placement => !placement.ok) ?? []
  add('flag-placement-missing', e.kind !== 'flag' || !input.flagPlacementError && missing.length === 0 && failed.length === 0,
    input.flagPlacementError ?? { missing: missing.map(arm => arm.key), placements: failed.map(({ arm, ok, detail }) => ({ arm, ok, detail })) })
  const placements = input.placements ?? []
  const placementRemoved = e.kind === 'block' && e.status === 'stopped' && (e.phase ?? 0) >= 1 && placements.length === 0 && input.placementError === undefined
  add('no-placements', placementRemoved || e.kind !== 'block' || !input.placementError && placements.length > 0, input.placementError)
  add('placement-removed', !placementRemoved)
  const unpublished = placements.filter(p => !p.published && !placements.some(other => other.published && other.collection === p.collection && String(other.id) === String(p.id)))
  add('placement-unpublished', unpublished.length === 0, placementDetails(unpublished.map(placement => ({ placement, detail: {} })), placements, input))
  const nested = placements.filter(p => p.published).flatMap(placement => (placement.nestedTests ?? []).map(detail => ({ placement, detail })))
  const seenPairs = new Set<string>()
  const uniqueNested = nested.filter(({ placement, detail }) => {
    const key = JSON.stringify([placement.collection, String(placement.id), placement.locale, detail.outerSlug ?? detail.outer, detail.innerSlug ?? detail.inner])
    if (seenPairs.has(key)) return false
    seenPairs.add(key)
    return true
  })
  add('nested-tests', nested.length === 0, placementDetails(uniqueNested, placements, input))
  const duplicates = placements.filter(p => p.published && p.duplicateRows)
  add('duplicate-version-row', duplicates.length === 0, placementDetails(duplicates.map(placement => ({ placement, detail: {} })), placements, input))
  const identical = placements.filter(p => p.published).flatMap(placement => (placement.identicalSlots ?? [])
    .filter(slot => e.arms.some(arm => arm.key === slot && arm.kind !== 'holdout'))
    .map(arm => ({ placement, detail: { arm } })))
  for (const detail of placementDetails(identical, placements, input)) {
    const { arm, ...page } = detail
    checks.push({ code: 'version-identical', ok: true, warning: true, detail: { arm, ...page } })
  }
  const missingVersions = (slots: BlockPlacement['slots']) => e.arms.filter(arm => arm.kind !== 'holdout' && arm.key !== 'holdout' && !(slots[arm.key] > 0)).map(arm => arm.key)
  const empty = placements.filter(placement => placement.published && missingVersions(placement.slots).length > 0)
  add('empty-slot', e.kind !== 'block' || empty.length === 0, placementDetails(
    empty.map(placement => ({ placement, detail: { slots: placement.slots, missing: missingVersions(placement.slots) } })), placements, input,
    { findingKey: detail => JSON.stringify(detail.missing), includeLocaleCodes: true },
  ))
  add('make-content-unsupported', true)
  const localized = placements.find(placement => placement.localized)
  if (localized) Object.assign(checks[checks.length - 1]!, { warning: true, detail: localized.title })
  add('layer-unit-mismatch', e.layer == null || input.layer?.unitType === e.unitType)
  const free = 100 - new Set(input.layer?.usedSlices).size
  add('layer-full', e.layer == null || !!input.layer && free >= e.allocation, { available: free, requested: e.allocation,
    ...(input.layerOccupancy ? { occupancy: input.layerOccupancy } : {}) })
  for (const detail of input.goalContent?.unchecked ?? []) checks.push({ code: 'placement-unchecked', ok: true, warning: true, detail })
  const protectedGoals = [relationshipId(e.metrics?.primary), ...e.metrics?.guardrails?.map(relationshipId) ?? []].map(String)
  const asymmetric = input.metrics.filter(metric => metric.source.startsWith('click:') && input.goalContent && asymmetricGoal(input.goalContent, metric.source, e.arms))
  add('goal-in-some-versions', !asymmetric.some(metric => protectedGoals.includes(String(metric.id))), asymmetric.filter(metric => protectedGoals.includes(String(metric.id))).map(metric => ({ metricId: metric.id, name: metric.name })))
  for (const metric of asymmetric.filter(metric => !protectedGoals.includes(String(metric.id)))) checks.push({ code: 'goal-in-some-versions', ok: true, warning: true, detail: { metricId: metric.id, name: metric.name } })
  const unknown = input.metrics.filter(metric => !metric.source.startsWith('events:') && !metric.source.startsWith('click:') && !input.metricSources?.some(source => source.id === metric.source))
  add('unknown-metric-source', unknown.length === 0, unknown.map(({ id, source }) => ({ id, source })))
  const mismatches = input.metrics.filter(metric => !metric.source.startsWith('events:') && !metric.source.startsWith('click:') && e.unitType === 'user' && input.metricSources?.some(source => source.id === metric.source && source.keyedBy === 'visitor'))
  add('unit-source-mismatch', mismatches.length === 0, mismatches.map(({ id, source }) => ({ id, source })))
  const pathRules = (e.targeting ?? []).flatMap((rule, index) => rule.kind !== 'cohort' && rule.attribute === 'path' ? [index] : [])
  add('block-path-rule', e.kind !== 'block' || pathRules.length === 0, { rules: pathRules })
  const attributeRules = (e.targeting ?? []).filter(rule => rule.kind !== 'cohort')
  const undeclared = attributeRules.filter(rule => !Object.hasOwn(input.attributeKeys ?? {}, rule.attribute))
  add('undeclared-targeting-key', undeclared.length === 0, { message: 'Targeting uses an undeclared attribute.', attributes: undeclared.map(rule => rule.attribute) })
  const invalidRules = attributeRules.filter(rule => {
    const type = Object.hasOwn(input.attributeKeys ?? {}, rule.attribute) ? input.attributeKeys![rule.attribute]!.type : undefined
    if (!type) return false // Report undeclared keys through their own refusal.
    const validValue = type === 'string' && ['in', 'nin'].includes(rule.op)
      ? Array.isArray(rule.value) && rule.value.length > 0 && rule.value.every(value => typeof value === 'string')
      : typeof rule.value === type && (type !== 'number' || Number.isFinite(rule.value))
    return !isOpValid(type, rule.op) || !validValue
  })
  add('invalid-targeting-rule', invalidRules.length === 0, { attributes: invalidRules.map(rule => rule.attribute) })
  return [...checks, ...checkCohorts(e, input.cohortFacts)]
}
