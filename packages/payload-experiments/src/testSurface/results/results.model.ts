import { COHORT_COPY, cohortExitsLabel } from '../copy/cohorts.js'
import type { DocId, Status } from '../../types/contracts.js'
import type { PhaseSummary, ResultsResponse } from '../../types/endpoints.js'
import type { Snapshot } from '../../types/snapshot.js'
import { isLongDuration } from '../../results/verdict.js'
import { METRICS_COPY } from '../copy/metrics.js'
import { wordSnapshotVerdict, type RefreshMode, type VerdictWordingFacts } from '../../results/verdictWording.js'
import { createDateFormatter, type DateFormatter } from '../format/date.js'
import { pausedShareCopy, schedulePopulationCopy } from '../copy/schedule.js'
import type { roundProgress } from '../format/roundProgress.js'
import { READINESS_COPY, placementUncheckedCopy, versionPageUnavailableCopy, versionPageUncheckedCopy } from '../copy/readiness.js'
import { armLabel, phaseKindLabel, verdictCodeLabel } from '../labels.js'
import {
  RESULTS_COPY, VERDICT_COPY, cappedCount, collectingCopy, conflictCopy, decidedTitle, exclusionCopy,
  ignoredCopy, keepRunningTo, metricUnavailable, moreDays, moreWeekends, pastPlannedEnd, roundLabel, shareCopy, shippingTitle, srmP, uncappedTotal,
} from '../copy/results.js'
import { MISSING, formatCI, formatCount, formatMetric, formatPercent, formatProbability } from './format.js'
import { legacyMinimum, legacyRolloutLine, legacyTooFew } from './legacy.js'
import { isLegacySnapshot, type DisplaySnapshot } from './snapshot.js'

import { placementDetailKey } from '../placements/placementLabels.model.js'
import type { PlacementLabel } from '../placements/placementLabels.model.js'

type Metric = Snapshot['metrics'][number]
type Arm = Metric['perArm'][number]
type Decision = { phase: number; winnerArm?: string }

export function defaultRound({ phases, decision, status }: Pick<ResultsResponse, 'phases'> & {
  decision?: Decision | null; status: Status
}): number | null {
  if ((status === 'decided' || status === 'archived') && decision) return decision.phase
  return phases.reduce<number | null>((latest, phase) => latest === null || phase.phase > latest ? phase.phase : latest, null)
}

export function roundOptions(phases: PhaseSummary[]) {
  return phases.map(phase => ({ value: phase.phase, label: roundLabel(phase.phase, phaseKindLabel(phase.phaseKind)) }))
}

export type VerdictCardModel =
  | { title: string; finding: string | null; detail: string | null }
  | { headline: string; detail: string; guardrailLine?: string }

/** The verdict card shows wording derived from the stored numbers (wordVerdict), never a
 * different verdict: code, recommended version and numbers come from the snapshot as stored. */
export function verdictCard({ snapshot, decisionSnapshot, isDecidedTestRound, winnerLabel, controlLabel, keepRunningAction, groups = [], ended = false, refresh }: {
  controlLabel?: string; snapshot: DisplaySnapshot; decisionSnapshot?: DisplaySnapshot; isDecidedTestRound: boolean; winnerLabel: string
  keepRunningAction?: string | null
  /** The round's versions (key, name, kind), so the wording can name them. */
  groups?: VerdictWordingFacts['groups']
  /** The round is over, so a "collecting" result reads as stopped early. */
  ended?: boolean
  /** Whether this screen has a Refresh results button (see RefreshMode). */
  refresh?: RefreshMode
}): VerdictCardModel {
  const word = (stored: DisplaySnapshot, roundEnded: boolean) => wordSnapshotVerdict(stored, { groups, controlLabel, ended: roundEnded, refresh })
  if (isDecidedTestRound) {
    const decided = decisionSnapshot ? word(decisionSnapshot, true) : null
    return { title: decidedTitle(winnerLabel), finding: decided?.finding ?? null, detail: decided?.detail || null }
  }
  const { code, finding, headline, detail, guardrailLine } = word(snapshot, ended)
  const shown = code === 'keep-running' && !isLongDuration(snapshot.power) && keepRunningAction !== undefined
    ? [finding, keepRunningAction].filter(Boolean).join(' ') : headline
  return { headline: shown, detail, ...(guardrailLine === undefined ? {} : { guardrailLine }) }
}

/** Plain notes for the Data quality panel: never a badge, never opens the panel. */
export function qualityNotes({ method, clickGoal, browserWritable, ended = false }: {
  method?: Snapshot['method']; clickGoal?: boolean; browserWritable?: boolean
  /** The round is over (stopped, decided or archived): the notes speak in the past. */
  ended?: boolean
}): string[] {
  return [
    ...(clickGoal ? [METRICS_COPY.clickPrimary] : browserWritable ? [RESULTS_COPY.browserBots] : []),
    ...(method ? [(ended ? RESULTS_COPY.methodNotesEnded : RESULTS_COPY.methodNotes)[method]] : []),
  ]
}

export function rolloutLine(snapshot: DisplaySnapshot, phase: PhaseSummary, phases: PhaseSummary[], decision?: Pick<Decision, 'winnerArm'>): string | null {
  if (snapshot.phaseKind !== 'rollout') return null
  return isLegacySnapshot(snapshot) ? legacyRolloutLine(snapshot, phase, phases, decision) : currentRolloutLine(snapshot, phase)
}

function currentRolloutLine(snapshot: Snapshot, phase: PhaseSummary): string | null {
  return snapshot.winnerArm === null ? null
    : shippingTitle(phase.arms.find(arm => arm.key === snapshot.winnerArm)?.label ?? armLabel(snapshot.winnerArm))
}

export interface CappedCellModel { statistic: string; totalLine?: string; cappedLine?: string; notice?: string }
export function cappedCell({ metric, arm, caps }: {
  metric: Pick<Metric, 'metricId' | 'kind'> & { capNotice?: 'no-history' }
  arm?: Arm; caps?: Snapshot['params']['caps']
}): CappedCellModel {
  const cap = caps?.[metric.metricId]
  const model: CappedCellModel = { statistic: formatMetric(arm?.mean, metric.kind) }
  if (metric.kind !== 'revenue') return model
  if (cap?.resolvedCap === null || (!cap && metric.capNotice === 'no-history')) model.notice = RESULTS_COPY.noCap
  if (arm?.capped) {
    model.totalLine = uncappedTotal(formatMetric(arm.capped.uncappedTotal, metric.kind))
    model.cappedLine = cappedCount(formatCount(arm.capped.cappedCount), formatMetric(cap?.resolvedCap, metric.kind))
  }
  return model
}

export type ComparisonModel = {
  method: 'sequential'; lift: string; ci: string; adjustedCI?: string; pValue: string; pValueAdjusted?: string
  significance: string
} | { method: 'bayesian'; chanceToWin: string; ci: string; risk: string; significance: string }
export interface ArmRow {
  key: string; label: string; n: string; value: string; capped: CappedCellModel
  rate?: string; lift?: string; chanceToWin?: string; baseline?: string; comparison?: ComparisonModel
}
export function armRows({ snapshot, phase, metricId }: { snapshot: DisplaySnapshot; phase: PhaseSummary; metricId: DocId }): ArmRow[] {
  const metric = snapshot.metrics.find(metric => metric.metricId === metricId)
  const people = (key: string) => metric?.perArm.find(arm => arm.arm === key)?.n ?? snapshot.exposures.perArm[key]
  // Only a stored zero counts as "nobody yet"; a count the snapshot lacks keeps its stored values.
  const nobody = (key: string | undefined) => key !== undefined && people(key) === 0
  // A test compares with the Original; a rollout with the holdout.
  const baselineKey = phase.arms.find(arm => arm.kind === (snapshot.phaseKind === 'rollout' ? 'holdout' : 'control'))?.key
  return phase.arms.map(group => {
    const arm = metric?.perArm.find(arm => arm.arm === group.key)
    const empty = nobody(group.key)
    const computed = cappedCell({ metric: metric ?? phase.metrics.find(metric => metric.metricId === metricId) ?? { metricId, kind: 'count' }, arm, caps: snapshot.params.caps })
    // A group nobody has seen has no rate yet: "—", never "0.0%" (display only; stored numbers are untouched).
    const cell = empty ? { statistic: MISSING, ...(computed.notice ? { notice: computed.notice } : {}) } : computed
    const row: ArmRow = {
      key: group.key, label: group.label, n: formatCount(people(group.key)),
      rate: cell.statistic,
      value: metric?.kind === 'binomial' ? formatCount(arm?.converters) : cell.statistic, capped: cell,
    }
    if (group.kind === 'holdout') return { ...row, baseline: snapshot.phaseKind === 'rollout' ? RESULTS_COPY.holdoutBaseline : RESULTS_COPY.holdout }
    if (group.kind === 'control' && snapshot.phaseKind === 'test') return { ...row, baseline: group.label }
    const comparison = metric?.comparisons.find(comparison => comparison.arm === group.key)
    // No change can be read until both this group and the one it is compared with have people.
    if (!comparison || empty || nobody(baselineKey)) return row
    row.lift = formatPercent(comparison.lift, true)
    if (snapshot.method === 'bayesian' && Number.isFinite(comparison.chanceToWin)) row.chanceToWin = formatPercent(comparison.chanceToWin)
    const common = { ci: formatCI(comparison.ci), significance: RESULTS_COPY.significance[comparison.significant] }
    row.comparison = snapshot.method === 'bayesian'
      ? { ...common, method: 'bayesian', chanceToWin: formatPercent(comparison.chanceToWin), risk: formatPercent(comparison.risk) }
      : {
        ...common, method: 'sequential', lift: formatPercent(comparison.lift, true),
        ...(snapshot.alphaAdjusted !== snapshot.alpha && comparison.ciAdjusted !== undefined ? { adjustedCI: formatCI(comparison.ciAdjusted) } : {}),
        pValue: formatProbability(comparison.pValue),
        ...(snapshot.alphaAdjusted !== snapshot.alpha && comparison.pValueAdjusted !== undefined ? { pValueAdjusted: formatProbability(comparison.pValueAdjusted) } : {}),
      }
    return row
  })
}

interface RoundLineInput { snapshot: DisplaySnapshot; phaseKind: Snapshot['phaseKind']; status: Status }

export function runningPlanLine(snapshot: DisplaySnapshot, progress: ReturnType<typeof roundProgress>, formatDate: DateFormatter): string {
  const date = progress.end === null ? null : (progress.timeZone ? createDateFormatter(progress.timeZone) : formatDate)(progress.end)
  const planned = date === null ? RESULTS_COPY.plannedEnd
    : progress.daysToGo === 0 ? pastPlannedEnd(date) : keepRunningTo(date)
  const days = snapshot.power.daysRemaining
  if (days === null || progress.daysToGo === null || days <= progress.daysToGo) return planned
  const extra = progress.daysPerWeekend && days > 1
    ? moreWeekends(formatCount(Math.ceil(days / progress.daysPerWeekend))) : moreDays(formatCount(Math.ceil(days)))
  return `${planned} ${extra}`
}

export function powerLine({ snapshot, phaseKind, status }: RoundLineInput, planned: string | null): string | null {
  if (phaseKind !== 'test' || status !== 'running' || snapshot.verdict.code !== 'collecting') return null
  return isLongDuration(snapshot.power) ? RESULTS_COPY.infeasible : planned
}

export interface ResultsContext {
  placementLabels?: Map<string, PlacementLabel>
  status?: string; phase?: PhaseSummary; minExposuresPerArm?: number
  inLayer?: boolean; layerSlices?: number | readonly number[]; allocation?: number
  /** Whether this screen has a Refresh results button (see RefreshMode). */
  refresh?: RefreshMode
  /** The round is over, so nothing is still being collected. */
  ended?: boolean
}
function comparedKeys(snapshot: DisplaySnapshot, phase?: PhaseSummary): string[] {
  return phase ? phase.arms.filter(arm => arm.kind !== 'holdout' || snapshot.phaseKind === 'rollout').map(arm => arm.key)
    : Object.keys(snapshot.exposures.perArm).filter(key => key !== 'holdout' || snapshot.phaseKind === 'rollout')
}
function smallest(values: Array<number | undefined>): number | undefined {
  if (!values.length || values.some(value => value === undefined || !Number.isFinite(value))) return undefined
  return values.reduce<number | undefined>((min, value) => min === undefined || (value !== undefined && value < min) ? value : min, undefined)
}

/** Only selects stored counts; never estimates sample sizes or power in the UI. */
export function collectingLine({ snapshot, phaseKind }: RoundLineInput, ctx: ResultsContext = {}): string | null {
  if (phaseKind !== 'rollout' || snapshot.verdict.code !== 'rollout-collecting') return null
  const keys = comparedKeys(snapshot, ctx.phase)
  const primary = snapshot.metrics.find(metric => metric.role === 'primary')
  return collectingCopy(
    formatCount(smallest(keys.map(key => snapshot.exposures.perArm[key]))),
    formatCount(isLegacySnapshot(snapshot) ? legacyMinimum(snapshot, ctx) : snapshot.minExposuresPerArm),
    formatCount(smallest(keys.map(key => primary?.perArm.find(arm => arm.arm === key)?.converters))),
    formatCount(primary ? snapshot.params.minSampleSizes[primary.metricId] : undefined),
  )
}

export interface DataQualityItem { id: string; message: string; detail?: string; nextStep: string; href?: string; shares?: string[]
  /** How much it needs attention, when the item's kind alone does not say (see DataQualityPanel). */
  quality?: 'ok' | 'watch' | 'problem' }
export function dataQuality(snapshot: DisplaySnapshot, ctx: ResultsContext = {}): DataQualityItem[] {
  const items: DataQualityItem[] = (snapshot.health ?? []).map(item => {
    if (item.code === 'cohort-no-exposures') return { id: item.code, message: COHORT_COPY.noExposures, nextStep: '' }
    if (item.code === 'paused-share') return { id: item.code, message: pausedShareCopy(item.pausedDays), nextStep: '' }
    if (item.code === 'schedule-population') return { id: item.code, message: schedulePopulationCopy(item.summary), nextStep: '' }
    if (item.code === 'rapid-browser-events') return {
      id: item.code, message: RESULTS_COPY.rapidBrowserEvents, nextStep: RESULTS_COPY.rapidBrowserEventsNext,
    }
    return {
      id: item.code === 'placement-unchecked' ? `${item.code}:${JSON.stringify(item.detail)}` : `${item.code}:${'path' in item ? item.path : item.metricId}`, message: item.code === 'placement-unchecked' ? placementUncheckedCopy(ctx.placementLabels?.get(placementDetailKey(item.detail))?.title ?? item.detail.path ?? 'This page') : item.code === 'goal-in-some-versions' ? `${item.name} now appears in some versions but not all, so this result is no longer a fair comparison. Add it to every version, or remove it.` : READINESS_COPY.needsAttention,
      ...(item.code === 'placement-unchecked' ? { href: ctx.placementLabels?.get(placementDetailKey(item.detail))?.href } : {}),
      nextStep: item.code === 'placement-unchecked' ? `Open ${ctx.placementLabels?.get(placementDetailKey(item.detail))?.title ?? item.detail.path ?? 'the page'}` : item.code === 'goal-in-some-versions' ? 'Edit the versions' : item.code === 'version-page-unavailable' ? versionPageUnavailableCopy(item.path, ctx.status) : versionPageUncheckedCopy(item.path, ctx.status),
    }
  })
  const srmTotal = Object.keys(snapshot.srm.expected).reduce((total, key) => total + (snapshot.exposures.perArm[key] ?? 0), 0)
  if (snapshot.srm.flagged) items.push({
    id: 'srm', message: srmP(formatProbability(snapshot.srm.p)), nextStep: RESULTS_COPY.srm,
    shares: Object.entries(snapshot.srm.expected).map(([key, expected]) => shareCopy(
      ctx.phase?.arms.find(arm => arm.key === key)?.label ?? armLabel(key), formatPercent(expected),
      formatPercent(srmTotal > 0 ? (snapshot.exposures.perArm[key] ?? 0) / srmTotal : undefined),
    )),
  })
  const exposures = snapshot.exposures
  if ((exposures.cohortExits ?? 0) > 0) items.push({
    id: 'cohort-exits', message: cohortExitsLabel(exposures.cohortExits!), nextStep: '',
  })
  if (exposures.excludedMultiArm > 0 || exposures.multiArmShare > 0) items.push({
    id: 'multi-group', message: RESULTS_COPY.multiGroup,
    detail: exclusionCopy(formatCount(exposures.excludedMultiArm), formatPercent(exposures.multiArmShare)), nextStep: RESULTS_COPY.multiGroupNext,
  })
  if (exposures.armMismatch > 0) items.push({
    id: 'mismatch', message: RESULTS_COPY.mismatch, detail: ignoredCopy(formatCount(exposures.armMismatch)), nextStep: RESULTS_COPY.mismatchNext,
  })
  if (exposures.identityConflictShare > 0) items.push({
    id: 'identity', message: RESULTS_COPY.identity, detail: conflictCopy(formatPercent(exposures.identityConflictShare)), nextStep: RESULTS_COPY.identityNext,
  })
  if (isLegacySnapshot(snapshot) ? legacyTooFew(snapshot)
    : snapshot.verdict.code === 'collecting' || snapshot.verdict.code === 'rollout-collecting') items.push({
    // Too few people early in a running round is normal, not an exception: no badge.
    id: 'too-few', ...(ctx.ended ? { message: RESULTS_COPY.tooFewEnded, nextStep: '' } : { message: RESULTS_COPY.tooFew, nextStep: RESULTS_COPY.tooFewNext, quality: 'ok' as const }),
  })
  const slices = typeof ctx.layerSlices === 'number' ? ctx.layerSlices : ctx.layerSlices?.length
  if (ctx.inLayer && slices !== undefined && ctx.allocation !== undefined && slices < ctx.allocation) items.push({
    id: 'layer', message: RESULTS_COPY.layerFull, nextStep: RESULTS_COPY.layerNext,
  })
  for (const metric of snapshot.metrics) if (metric.unavailable !== undefined) items.push({
    id: `metric-${metric.metricId}`, message: metricUnavailable(metric.name, metric.unavailable), nextStep: refreshStep(ctx.refresh, RESULTS_COPY.unavailableNext),
  })
  return items
}

export function verdictLabel(snapshot: DisplaySnapshot, controlLabel?: string): string {
  return verdictCodeLabel(snapshot.verdict.code, controlLabel)
}

/** A next step that says "Refresh results", for the screen it is read on. */
export function refreshStep(refresh: RefreshMode | undefined, here: string): string {
  return !refresh || refresh === 'here' ? here : VERDICT_COPY.unavailableActionElsewhere[refresh]
}
