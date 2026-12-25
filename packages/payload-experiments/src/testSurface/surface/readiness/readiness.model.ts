import { isCohortRule } from '../../../cohorts/rule.js'
import { COHORT_COPY } from '../../copy/cohorts.js'
import { nestedTestCopy } from '../../../puck/nestedTestCopy.js'
import { SURFACE_COPY } from '../../copy/surface.js'
import type { ReadinessCode, PreflightResult } from '../../../types/endpoints.js'
import type { SerializedFlagPoint } from '../../../types/admin.js'
import type { TestDocument } from '../testDocument.model.js'
import type { DateFormatter } from '../../format/date.js'
import { roundProgress } from '../../format/roundProgress.js'
import { actionGroupLabel } from '../../actions/actions.model.js'
import { duplicateVersionCopy, unpublishedPlacementsCopy, asymmetricGoalsCopy, placementUncheckedCopy, interactingTestsCopy, sameAddressCopy, identicalVersionCopy, unsupportedContentCopy, versionPageUnavailableCopy, versionPageUncheckedCopy, placementFailureCopy, pageInUseCopy, unpublishedPageCopy, READINESS_COPY as C, attributeNext, contentNext, draftContentNext, unsavedContentNext, partialContentNext, summaryContentNext, goalPeopleNext, parameterNext, placementNext, ruleNext, versionsNext } from '../../copy/readiness.js'
import { PLACEMENT_LANGUAGES, placementLanguageSuffix } from '../../copy/languages.js'
import { METRICS_COPY } from '../../copy/metrics.js'
import { preflightPlacementLabel } from '../../placements/placementLabels.js'
import { hasBrowserWritablePrimary } from '../../readinessRead.js'
import { occupancyMessage } from '../../copy/readiness.js'

import { normalisePath } from '../../../runtime/normalisePath.js'
import { testPageCollection } from '../pagePicker/pagePicker.model.js'
import type { ActionTestApi, SurfaceProps } from '../contracts.js'
import { SECTION_ORDER, type SectionId } from '../contracts.js'
export type ReadinessContext = Pick<TestDocument, 'arms' | 'unitType' | 'flagPoint' | 'targeting'> & {
  editorPage?: SurfaceProps['editorPage']
  editorPlacementMessage?: string
  collectionLabel?: string
  contentLocales?: PreflightResult['contentLocales']
  placements?: PreflightResult['placements']
  pagePlacements?: PreflightResult['pagePlacements']
  flagPoints?: readonly Pick<SerializedFlagPoint, 'id' | 'params'>[]
}
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const first = (value: unknown): Record<string, unknown> => object(Array.isArray(value) ? value[0] : value)
const text = (value: unknown, fallback: string): string => typeof value === 'string' && value.trim() ? value.trim() : fallback
const detailText = (value: unknown, fallback: string): string => typeof value === 'string' ? text(value, fallback) : text(first(value).message ?? first(value).detail, fallback)
const group = (key: unknown, ctx: ReadinessContext): string => {
  const found = ctx.arms.find(item => item.key === key)
  return found ? actionGroupLabel(found.key, found.label) : C.groupFallback
}
const hasLanguages = (value: unknown) => object(value).allLocales === true || Array.isArray(object(value).locales)
const detailRows = (detail: unknown) => Array.isArray(detail) && detail.length && detail.some(hasLanguages) ? detail : [first(detail)]
const row = (section: SectionId | 'header', next: (detail: unknown, ctx: ReadinessContext) => string | null) => ({ section, next })
const versions = row('versions', detail => versionsNext(detailText(detail, C.versionFallback)))

type ContentGuidance = { sentence: string; nextStep?: string }
const samePage = (detail: Record<string, unknown>, page: { collection?: string; id?: string | number }) =>
  page.id !== undefined && detail.collection === page.collection && String(detail.id) === String(page.id)
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

function emptyContentGuidance(detail: unknown, ctx: ReadinessContext): ContentGuidance[] {
  const placements = Array.isArray(detail) ? detail.map(object) : []
  const versions = ctx.arms.filter(arm => arm.kind !== 'holdout' && arm.key !== 'holdout')
  if (!placements.length) {
    const { missing, draftReady } = object(detail)
    const missingKeys = strings(missing)
    const draftKeys = strings(draftReady)
    const affected = versions.filter(arm => missingKeys.includes(arm.key))
    const labels = affected.filter(arm => !draftKeys.includes(arm.key)).map(arm => group(arm.key, ctx))
    const draftLabels = affected.filter(arm => draftKeys.includes(arm.key)).map(arm => group(arm.key, ctx))
    return [{ sentence: summaryContentNext(labels, draftLabels) || C.summaryMissingVersionContent }]
  }
  const localeLabels = ctx.contentLocales?.labels ?? {}
  const labelFor = (code: string) => {
    const label = localeLabels[code] ?? code
    return Object.values(localeLabels).filter(value => value === label).length > 1 ? PLACEMENT_LANGUAGES.labelWithCode(label, code) : label
  }
  const namedPages = placements.some(hasLanguages) || new Set(placements.map(page => JSON.stringify([page.collection, page.id]))).size > 1
  const guidance = placements.flatMap(page => {
    const drafts = ctx.placements?.filter(row => row.detail === 'Draft' && samePage(page, row)) ?? []
    const live = ctx.editorPage && samePage(page, ctx.editorPage) ? ctx.editorPage.versionContent : undefined
    const localeCodes = strings(page.localeCodes)
    const localized = hasLanguages(page)
    const title = text(page.title, 'the page')
    const suffix = placementLanguageSuffix({ allLocales: page.allLocales === true, locales: strings(page.locales) })
    const baseTitle = suffix && title.endsWith(suffix) ? title.slice(0, -suffix.length) : title
    const published = object(page.slots)
    return versions.flatMap(arm => {
      const slot = arm.key
      if (slot === 'holdout' || Number(published[slot]) > 0) return []
      const label = group(arm.key, ctx)
      const states = new Map<'draft' | 'editor' | 'partial' | 'empty', string[]>()
      for (const locale of localeCodes.length ? localeCodes : [undefined]) {
        const matching = drafts.filter(row => locale === undefined ? !localized && !hasLanguages(row) : row.localeCodes?.includes(locale))
        const liveState = !localized || locale !== undefined && locale === ctx.contentLocales?.selected ? live?.[slot] : undefined
        const hasContent = (row: PreflightResult['placements'][number]) => (row.slots?.[slot] ?? 0) > 0
        // Multiple blocks on a page all need content in the matching saved draft.
        const savedFilled = matching.length > 0 && matching.every(hasContent)
        const state = liveState === 'empty' || liveState === 'partial' ? liveState
          : savedFilled ? 'draft' : liveState === 'filled' ? 'editor'
          : matching.some(row => hasContent(row) || row.partlyFilledSlots?.includes(slot)) ? 'partial' : 'empty'
        const labels = states.get(state) ?? []
        if (locale !== undefined) labels.push(labelFor(locale))
        states.set(state, labels)
      }
      return [...states].map(([state, labels]): ContentGuidance => {
        const pageTitle = labels.length && (states.size > 1 || page.allLocales !== true)
          ? `${baseTitle}${placementLanguageSuffix({ locales: labels })}` : title
        if (state === 'draft') return { sentence: draftContentNext(label, pageTitle), nextStep: C.publishPage }
        if (state === 'editor') return { sentence: unsavedContentNext(label), nextStep: C.saveAndPublishPage }
        if (state === 'partial') return { sentence: partialContentNext(label, pageTitle) }
        return { sentence: contentNext(label, namedPages ? pageTitle : undefined) }
      })
    })
  })
  if (!guidance.length) return [{ sentence: C.addMissingVersionContent }]
  return [...new Map(guidance.map(item => [item.sentence, item])).values()]
}

/** Saved content guidance uses the same page refresh as the placement notice. */
export function editorContentNotice(preflight: PreflightResult | null, ctx: ReadinessContext) {
  const page = ctx.editorPage
  const detail = preflight?.checks.find(check => check.code === 'empty-slot' && !check.ok)?.detail
  if (!page || !Array.isArray(detail)) return
  return emptyContentGuidance(detail.filter(row => samePage(object(row), page)), ctx).find(item => item.nextStep)?.sentence
}

/** Exhaustive mapping of the checkStart ReadinessCode union, including all ten invariant checks. */
export const READINESS: Record<ReadinessCode, { section: SectionId | 'header'; next(detail: unknown, ctx: ReadinessContext): string | null; nextStep?: string | ((detail: unknown, ctx: ReadinessContext) => string | undefined) }> = {
  'make-content-unsupported': row('header', detail => unsupportedContentCopy(text(detail, 'This page'))),
  'goal-in-some-versions': { ...row('win', detail => asymmetricGoalsCopy(detail)), nextStep: 'Edit the versions' },
  'placement-unchecked': { ...row('versions', detail => placementUncheckedCopy(text(object(detail).title ?? object(detail).path, 'This page'))), nextStep: detail => `Open ${text(object(detail).title ?? object(detail).path, 'the page')}` },
  'invalid-status': row('header', () => null),
  'no-placements': row('what', (detail, ctx) => ctx.editorPlacementMessage ?? (detail === undefined ? C.noPlacements : placementFailureCopy(detail))),
  'placement-removed': row('what', () => C.placementRemoved),
  'placement-unpublished': { ...row('versions', unpublishedPlacementsCopy), nextStep: C.publishPage },
  'duplicate-version-row': { ...row('versions', detail => detailRows(detail).map(value => duplicateVersionCopy(text(object(value).title, 'this page'))).join('\n')), nextStep: detail => detailRows(detail).map(value => `Edit ${text(object(value).title, 'this page')}`).join('\n') },
  'nested-tests': row('versions', detail => nestedTestCopy.readiness(detail)),
  'interacting-tests': { ...row('versions', detail => interactingTestsCopy(text(first(detail).path, 'this page'), text(first(detail).status, 'running'), text(first(detail).name, 'another test'), first(detail).version === true)), nextStep: detail => `Open ${text(first(detail).name, 'the test')}${first(detail).version === true ? `\nEdit ${text(first(detail).path, 'this page')}` : ''}` },
  'empty-slot': { ...row('versions', (detail, ctx) => emptyContentGuidance(detail, ctx).map(item => item.sentence).join('\n') || null),
    nextStep: (detail, ctx) => emptyContentGuidance(detail, ctx)[0]?.nextStep },
  'flag-no-point': row('what', () => C.noPoint),
  'flag-params-invalid': row('versions', (detail, ctx) => {
    const issue = first(detail)
    const point = ctx.flagPoints?.find(item => item.id === ctx.flagPoint)
    const parameter = typeof issue.field === 'string' ? point?.params[issue.field]?.label ?? issue.field : C.parameterFallback
    return parameterNext(parameter, group(issue.arm, ctx))
  }),
  'flag-point-busy': row('what', detail => occupancyMessage(object(detail).occupancy) ?? C.busy),
  'flag-placement-missing': row('versions', (detail, ctx) => {
    if (typeof detail === 'string') return placementFailureCopy(detail)
    const value = object(detail)
    const placement = first(value.placements)
    const missing = Array.isArray(value.missing) ? value.missing[0] : undefined
    return placementNext(group(placement.arm ?? missing, ctx), detailText(typeof detail === 'string' ? detail : placement, ''))
  }),
  'no-primary-metric': row('win', () => C.noGoal),
  'unknown-metric-source': row('win', () => C.unknownGoal),
  'unit-source-mismatch': row('win', (_, ctx) => goalPeopleNext(ctx.unitType === 'user' ? 'signed-in users' : 'visitors')),
  'no-planned-duration': row('length', () => C.noDuration),
  'no-reach-per-day': row('length', () => C.noReach),
  'layer-full': row('versions', detail => occupancyMessage(object(detail).occupancy) ?? C.full),
  'layer-unit-mismatch': row('header', () => C.differentPeople),
  'page-in-use': { ...row('versions', (detail, ctx) => {
    const paths = object(detail).paths
    const path = text(Array.isArray(paths) ? paths[0] : undefined, 'this page')
    return occupancyMessage(object(detail).occupancy) ?? pageInUseCopy(path, pageArm(path, ctx)?.kind === 'variant', ctx.arms.find(arm => arm.kind === 'control')?.label)
  }), nextStep: C.choosePages },
  'page-no-targets': { ...row('versions', () => C.noTargets), nextStep: 'Choose pages' },
  'unknown-collection': row('versions', () => "That page type isn't set up for tests."),
  'version-identical': { ...row('versions', (detail, ctx) => identicalVersionCopy(text(object(detail).path, object(detail).title ? `${group(object(detail).arm, ctx)} on ${text(object(detail).title, 'this page')}` : group(object(detail).arm, ctx)), group('control', ctx))), nextStep: (detail, ctx) => `Edit ${text(object(detail).path, group(object(detail).arm, ctx))}` },
  'version-same-address': { ...row('versions', (detail, ctx) => sameAddressCopy(group(object(detail).arm, ctx), group(object(detail).otherArm, ctx), text(object(detail).path, 'this address'))), nextStep: 'Choose pages' },
  'page-target-unpublished': { ...row('versions', (detail, ctx) => {
    const path = text(typeof detail === 'string' ? detail : object(detail).path, 'This page')
    const arm = ctx.arms.find(item => item.key === object(detail).arm) ?? pageArm(path, ctx)
    const placement = (arm ? ctx.pagePlacements?.find(entry => entry.arm === arm.key) : undefined)
      ?? ctx.pagePlacements?.find(entry => normalisePath(entry.path) === normalisePath(path))
    return unpublishedPageCopy(path, ctx.pagePlacements && ctx.collectionLabel ? { original: arm?.kind === 'control', found: placement?.id != null && placement.published === false, collection: ctx.collectionLabel } : undefined, arm?.label)
  }), nextStep: C.choosePages },
  'page-targets-unchecked': row('versions', () => C.uncheckedPages),
  'version-page-unavailable': row('versions', detail => versionPageUnavailableCopy(text(detail, 'This page'))),
  'version-page-unchecked': row('versions', detail => versionPageUncheckedCopy(text(detail, 'This page'))),
  'page-user-unit': row('header', () => C.pageVisitors),
  'block-path-rule': { ...row('who', () => C.blockPathRule), nextStep: C.removeRule },
  'cohort-source-invalid': row('who', () => COHORT_COPY.invalid),
  'cohort-cycle': row('who', () => COHORT_COPY.cycle),
  'cohort-source-open': row('who', () => COHORT_COPY.open),
  'cohort-lookup-missing': row('who', () => COHORT_COPY.lookup),
  'cohort-build-timeout': row('who', () => COHORT_COPY.timeout),
  'invalid-targeting-rule': row('who', detail => {
    const attributes = object(detail).attributes
    return ruleNext(detailText(detail, Array.isArray(attributes) && attributes.length ? attributes.map(String).join(', ') : C.ruleFallback))
  }),
  'undeclared-targeting-key': row('who', detail => {
    const attributes = object(detail).attributes
    return attributeNext(text(Array.isArray(attributes) ? attributes[0] : object(detail).attribute, C.attributeFallback))
  }),
  'weights-total': versions, 'control-count': versions, 'control-first': versions, 'holdout-count': versions,
  'holdout-last': versions, 'variant-count': versions, 'invalid-key': versions, 'duplicate-key': versions,
  'slot-required': versions,
  'duplicate-slot': versions,
}

export type ReadinessCaveat = { key: string; sentence: string; href?: string; emphasized?: boolean
  /** The setup section the caveat concerns; the page shows it there, never in the action bar. */
  section: 'versions' | 'win'; metricId?: string }

/** Notes that don't block starting. The page shows each in the section it concerns ('page'); the Start dialog lists them all. */
export function readinessCaveats({ doc, preflight, statusReadPending }: Pick<ActionTestApi, 'doc' | 'preflight' | 'statusReadPending'>, adminRoute: string, location: 'page' | 'start' = 'page'): ReadinessCaveat[] {
  if (!doc || !preflight) return []
  const caveats: ReadinessCaveat[] = []
  const setup = doc.status === 'draft' || doc.status === 'stopped'
  if (setup) {
    if (preflight.checks.some(check => check.code === 'page-targets-unchecked' && check.warning)) {
      caveats.push({ key: 'page-targets-unchecked', sentence: C.uncheckedPages, section: 'versions' })
    }
    if (location === 'start' && !statusReadPending && hasBrowserWritablePrimary(preflight, doc.metrics?.primary)) {
      caveats.push({ key: 'browser-writable-primary', sentence: METRICS_COPY.browserWritablePrimary, emphasized: true, section: 'win' })
    }
  }
  for (const [index, check] of preflight.checks.entries()) {
    if (!check.warning) continue
    const key = `${check.code}:${index}`
    if (check.code === 'placement-unchecked') {
      const { title, href } = preflightPlacementLabel(check.detail, preflight, adminRoute)
      caveats.push({ key, sentence: placementUncheckedCopy(title), href, section: 'versions' })
    } else if (check.code === 'goal-in-some-versions' || check.code === 'make-content-unsupported' || (setup && check.code === 'version-identical')) {
      const sentence = READINESS[check.code].next(check.detail, doc)
      if (sentence) caveats.push({ key, sentence, section: check.code === 'goal-in-some-versions' ? 'win' : 'versions' })
    }
  }
  for (const [metricId, note] of new Map(preflight.goalNotes?.map(note => [String(note.metricId), note]))) {
    caveats.push({ key: `goal-note:${metricId}`, sentence: note.message, emphasized: true, section: 'win', metricId })
  }
  return caveats
}

export function blockingSteps(preflight: PreflightResult | null, ctx: ReadinessContext) {
  return (['header', ...SECTION_ORDER] as const).flatMap(section => (preflight?.checks ?? []).flatMap(check => {
    const mapping = Object.hasOwn(READINESS, check.code) ? READINESS[check.code] : undefined
    if (check.ok || (mapping?.section ?? 'what') !== section) return []
    const sentence = mapping ? mapping.next(check.detail, ctx) : SURFACE_COPY.next
    const arm = readinessArm(check.code, check.detail, ctx)
    const index = object(check.detail).rule
    const firstCohort = ctx.targeting?.findIndex(isCohortRule)
    const rule = check.code.startsWith('cohort-')
      ? typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 ? index : firstCohort
      : undefined
    return sentence ? [{ section, sentence, code: check.code, ...(arm ? { arm } : {}),
      ...(rule !== undefined && rule >= 0 ? { rule } : {}) }] : []
  }))
}
export function nextStep(preflight: PreflightResult | null, ctx: ReadinessContext) {
  const next = blockingSteps(preflight, ctx)[0]
  if (!next) return null
  const mapping = READINESS[next.code]
  const detail = preflight?.checks.find(check => !check.ok && check.code === next.code)?.detail
  const action = mapping && (typeof mapping.nextStep === 'function' ? mapping.nextStep(detail, ctx) : mapping.nextStep)
  return { ...next, ...(action ? { nextStep: action } : {}) }
}
export function errorSection(path: string): SectionId | undefined {
  if (['name', 'hypothesis', 'flagPoint'].some(field => path === field || path.startsWith(`${field}.`))) return 'what'
  if (/^(arms|pageCollection|allocation)(\.|$)/.test(path)) return 'versions'
  if (/^metrics(\.|$)/.test(path)) return 'win'
  if (/^(targeting)(\.|$)/.test(path)) return 'who'
  if (/^analysis\.(plannedDurationDays|reachPerDay)(\.|$)/.test(path)) return 'length'
  if (/^schedule(\.|$)/.test(path)) return 'schedule'
  if (/^(analysis|exposurePolicy|layer)(\.|$)/.test(path)) return 'advanced'
}
export function sectionBlocked(test: { preflight: PreflightResult | null; errors?: Record<string, string> }, section: SectionId) {
  if (Object.keys(test.errors ?? {}).some(path => errorSection(path) === section)) return true
  return !!test.preflight?.checks.some(check => !check.ok && (Object.hasOwn(READINESS, check.code) ? READINESS[check.code].section : 'what') === section)
}

export function sectionDone(test: { preflight: PreflightResult | null; doc?: Pick<TestDocument, 'targeting'> | null }): Record<SectionId, boolean> {
  return Object.fromEntries(SECTION_ORDER.map(section => [section,
    section === 'who' && test.doc && !test.doc.targeting?.length ? false : test.preflight ? !test.preflight.checks.some(check => !check.ok && (Object.hasOwn(READINESS, check.code) ? READINESS[check.code].section : SECTION_ORDER[0]) === section)
      : section === 'advanced',
  ])) as Record<SectionId, boolean>
}

export function displayDate(value: unknown, formatDate: DateFormatter): string | null {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null
  return formatDate(value)
}

export function testProgress(doc: TestDocument, now: number, timing?: import('../../../types/endpoints.js').SummaryResponse[string]['timing']) {
  const saved = doc.schedule
  const schedule = saved?.timeZone && (saved.startAt || saved.endAt || saved.windows?.length) ? {
    startAt: saved.startAt ?? undefined, endAt: saved.endAt ?? undefined, timeZone: saved.timeZone, windows: saved.windows ?? [],
  } : undefined
  const pauses = doc.status === 'paused' && doc.pausedAt ? [{ from: doc.pausedAt }] : []
  return roundProgress(doc.startedAt, doc.analysis?.plannedDurationDays, now, undefined,
    timing && timing.phase === doc.phase ? timing : { schedule, pauses })
}

function pageArm(path: string, ctx: ReadinessContext) {
  return ctx.arms.find(arm => arm.pageTarget && normalisePath(arm.pageTarget) === normalisePath(path))
}
export function pageReadinessContext(doc: TestDocument, preflight: PreflightResult | null, surface: SurfaceProps): ReadinessContext {
  return { ...doc, editorPage: surface.editorPage, editorPlacementMessage: surface.editorPlacementMessage,
    contentLocales: preflight?.contentLocales, placements: preflight?.placements,
    flagPoints: surface.flagPoints, pagePlacements: preflight?.pagePlacements,
    collectionLabel: testPageCollection(surface.pageCollections, doc, preflight?.pagePlacements)?.label }
}
/** First affected row in arm order; shared by the wizard and the test-page jump. */
export function readinessArm(code: ReadinessCode, detail: unknown, ctx: ReadinessContext) {
  if (code === 'version-same-address') return ctx.arms.find(arm => arm.key === object(detail).arm)?.key
  if (code === 'page-no-targets') return ctx.arms.find(arm => arm.kind !== 'holdout' && !arm.pageTarget)?.key
  const paths = code === 'page-in-use' ? object(detail).paths : code === 'page-target-unpublished' ? [detail] : []
  return ctx.arms.find(arm => arm.kind !== 'holdout' && arm.pageTarget && Array.isArray(paths) && paths.some(path => typeof path === 'string' && normalisePath(path) === normalisePath(arm.pageTarget!)))?.key
}
