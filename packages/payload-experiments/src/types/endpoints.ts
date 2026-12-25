import type { ArmKey, ArmKind, UnitType, DocId, ExperimentKind, ExposurePolicy, MetricSource, ResolvedOptions, Status } from './contracts.js'
import type { ContentReportReason } from './reasons.js'
import type { ArmSlot } from './puck.js'
import type { ReadinessCode } from '../transitions/checkStart.js'
export type { ReadinessCode } from '../transitions/checkStart.js'
import type { Snapshot, VerdictCode } from './snapshot.js'
import type { CohortReadinessCode } from '../cohorts/readiness.js'
import type { RoundTiming } from '../schedule/types.js'
export type ArmIssueCode = 'weights-total' | 'control-count' | 'control-first' | 'holdout-last' | 'holdout-count' | 'variant-count' | 'duplicate-key' | 'duplicate-slot' | 'slot-required' | 'invalid-key'
/** Content-report dismiss/restore refusals (CORE-44). */
export type ContentEntryRefusal = 'not-decided' | 'entry-not-found' | 'entry-ok' | 'entry-dismissed' | 'entry-not-dismissed'
export type OccupiedInRangeDetail = { otherTestId: DocId; otherTestName: string; from: string; to: string | null; place?: 'page' | 'setting' | 'traffic group'; timeZone?: string }
type ScheduleRefusal = 'not-live' | 'not-pausable' | 'paused' | 'schedule-invalid' | 'reschedule-past' | 'schedule-started'
export type RefusalCode = ArmIssueCode | CohortReadinessCode | 'cohort-build-timeout' | 'copy-unavailable' | 'copy-not-enabled' | 'copy-no-access' | 'copy-unique-field' | 'copy-orphaned' | 'transaction-lost' | 'nested-tests' | 'goal-in-some-versions' | 'placement-unchecked' | 'placement-unpublished' | 'duplicate-version-row' | 'interacting-tests' | 'placements-changed' | 'page-busy' | 'wrap-target-missing' | 'version-identical' | 'version-same-address' | 'unknown-collection' | 'not-found' | ContentEntryRefusal | 'no-planned-duration' | 'no-primary-metric' | 'no-placements' | 'placement-removed' | 'empty-slot' | 'page-in-use' | 'occupied-in-range' | 'page-no-targets' | 'page-target-unpublished' | 'page-user-unit' | 'version-page-unavailable' | 'version-page-unchecked' | 'flag-no-point' | 'flag-params-invalid' | 'flag-point-busy' | 'flag-placement-missing' | 'layer-full' | 'layer-unit-mismatch' | 'unknown-metric-source' | 'unit-source-mismatch' | 'no-reach-per-day' | ScheduleRefusal | 'invalid-status' | 'first-start-only' | 'stale-draft' | 'stale-edit' | 'round-changed' | 'commit-unverified' | 'allocation-lower' | 'confirmation-required' | 'invalid-winner' | 'slices-taken' | 'locked-placement' | 'not-implemented' | 'forbidden' | 'unauthenticated' | 'body-too-large' | 'invalid-body' | 'too-many-ids' | 'invalid-phase' | 'invalid-ids' | 'recompute-failed' | 'analysis-failed' | 'undeclared-targeting-key' | 'invalid-targeting-rule' | 'block-path-rule' | 'duplicate-metric'
export type ErrorEnvelope = { errors: Array<{ code: RefusalCode; message: string; detail?: unknown }> }
export type TransitionSuccess = { doc: Record<string, unknown>; revision: number }
export type StartExperimentWarning = { metricId: DocId; message: string }
export type StartExperimentFirstStartDetail = { status: Status; phase: number }
export type StartExperimentResult =
  | { status: 'started'; phase: number; revision: number; warnings: StartExperimentWarning[] }
  | { status: 'refused'; code: 'first-start-only'; message: string; detail: StartExperimentFirstStartDetail }
  | { status: 'refused'; code: Exclude<RefusalCode, 'not-found' | 'commit-unverified' | 'first-start-only'> | 'transaction-open'; message: string; detail?: unknown }
  | { status: 'not-found' }
export type AddMetricWarning = { code: 'goal-in-some-versions' | 'goal-added-mid-test' | 'placement-unchecked'; detail?: unknown }
export type AddMetricResult = TransitionSuccess & { warnings: AddMetricWarning[] }
export type AddMetricBody = RoundBody & { metric: DocId; role: 'secondary' | 'guardrail' }
/** When omitted, the action applies to the current round. */
export type RoundBody = { phase?: number }
export type PauseBody = RoundBody & { reason?: string }
export type RescheduleBody = RoundBody & { endAt: string | null }
export type AllocateBody = RoundBody & { allocation: number }
export type DecideBody = RoundBody & { winnerArm: string; note?: string; confirmation?: string }
export type ArchiveBody = RoundBody & { mode: 'stopped' | 'after-content' | 'discard' | 'hard-coded'; confirmation?: string }
export type DismissContentEntryBody = { collection: string; id: DocId }
export type DismissContentEntryResult = Pick<TransitionSuccess, 'doc'>
export type RestoreContentEntryBody = DismissContentEntryBody
export type RestoreContentEntryResult = Pick<TransitionSuccess, 'doc'>
export type ContentReport = { docs: MakeContentResult['docs'] } | MakeContentResult['docs']
export type MakeContentResult = TransitionSuccess & { docs: Array<{ collection: string; id: DocId; ok: boolean; detail?: ContentReportReason | string; error?: ContentReportReason | string; dismissedAt?: string; dismissedBy?: string | null }> }
export type PauseAttribution = { name: string; pausedAt: string | null }
export type PreflightResult = {
  /** Saved document version used for these checks. */
  document?: { status: Status; phase?: number; updatedAt?: string; pausedAt?: string | null }
  pauseAttribution?: PauseAttribution
  pauseLookupSkipped?: true
  /** Content language selection and labels when block placements are localized. */
  contentLocales?: { selected: string; labels: Record<string, string> }
  cohortSources?: CohortSourceOption[]
  cohortSummaries?: Array<{ rule: import('../cohorts/rule.js').CohortRule; summary: string }>
  goalNotes?: Array<{ metricId: DocId; message: string }>
  /** Advisory only. This does not affect Start readiness. */
  browserWritablePrimaryId?: DocId
  /** Advisory only: that browser-written main goal is a click goal, so the shorter click wording applies. */
  browserWritablePrimaryClick?: true
  checks: Array<{ code: ReadinessCode; ok: boolean; detail?: unknown; warning?: boolean }>
  pagePlacements?: Array<{ arm: string; path: string; collection?: string; id?: DocId | null; title?: string; published: boolean; slug?: string; url?: string; editorUrl?: string }>
  placements: Array<{ collection: string; id: DocId; title: string; locales?: string[]; allLocales?: true; localeCodes?: string[]; slotCount?: number; url?: string; editorUrl?: string; slots?: Record<ArmSlot, number>; partlyFilledSlots?: ArmSlot[]; ok: boolean; detail?: string }>
  baseline: { metricId: DocId; value: number; days: 28 } | null
  trafficPerDay: number | null
  scheduleTimeZone?: string
  timing?: RoundTiming
  estimate: { weeks: number; plannedDurationDays: number; sequentialTuningParameter: number; feasible: boolean } | null
}
export interface CohortEstimate {
  computedAt: string
  perArm: Partial<Record<ArmKey, { exposed: number; converters: Record<string, number> }>>
}
export interface CohortSourceRound {
  /** null: the manager cannot read this test's rounds (xp-phases access), so only "Latest round" is offered. */
  phase: number | null
  startedAt: string | null
  endedAt: string | null
  closedAt: string | null
  arms: Array<{ key: ArmKey; label: string; kind: ArmKind }>
  goals: Array<{ metricId: DocId; name: string }>
  estimate?: CohortEstimate
}
export interface CohortSourceOption {
  id: DocId
  name: string
  status: Status | 'scheduled'
  unitType: UnitType
  rounds: CohortSourceRound[]
}
export type CohortSourcesResult = { docs: CohortSourceOption[] }
export type PreviewTokenResult = { token: string }
export interface PhaseSummary extends RoundTiming {
  phase: number; phaseKind: 'test' | 'rollout'; startedAt: string; endedAt: string | null
  plannedDurationDays?: number
  cohortSummaries?: string[]
  arms: Array<{ key: string; label: string; kind: ArmKind }>
  metrics: Array<{ metricId: DocId; name: string; kind: MetricSource['kind']; role: 'primary' | 'secondary' | 'guardrail'; clickGoal?: true; browserWritable?: true; resolvedCap?: number | null; historyUnits?: number; capNotice?: 'no-history'
    /** Only a goal where less is better says so; more is better is the usual case. */
    direction?: 'decrease' }>
}
export type ResultsResponse = {
  /** Filled by the results endpoint from CORE-48: what a results reader may see about the test. */
  experiment?: { name: string; kind: ExperimentKind; status: Status }
  phases: PhaseSummary[]; snapshot: Snapshot | null; decisionSnapshot?: Snapshot; decision?: { phase: number; winnerArm: string }; series?: Array<{ computedAt: string; metricId: DocId; arm: string; lift: number; ci: [number | null, number | null] }> }
export type SummaryResponse = Record<DocId, { ready?: boolean; next?: { code: ReadinessCode; detail?: unknown }; health?: import('./snapshot.js').SnapshotHealth[]; timing?: RoundTiming & { phase: number }; exposures: number; days: number; verdict: { code: VerdictCode; headline: string } | null }>
// Client conversion value is accepted on the wire; the server stores 1 for client conversions.
export type EventBody = { events: Array<{ type: 'exposure'; experiment: string; phase: number; arm: string; policy: ExposurePolicy } | { type: 'conversion'; eventName: string; value?: number; idempotencyKey: string; attributes?: Record<string, string | number | boolean> }> }
export type AccessKind = 'manage' | 'readResults' | 'surface' | 'manifestKey' | 'browserEvents'

export type EndpointContext<TUser extends { id: string | number } = { id: string | number }> = { options: ResolvedOptions<TUser> }

export type ClickKeysResult = { keys: Array<{ key: string; arms: string[]; label: string }> }
export type PageRow = {
  id: DocId; title: string; path: string | null; pathKey: string | null; published: boolean
  address?: string
  draftAddress?: string
  status?: 'published' | 'draft' | 'changed'
  updatedAt?: string
  editor?: 'puck' | 'blocks'
  editorUrl?: string
}
export type PagesResult = { docs: PageRow[]; hasNextPage: boolean; pageLimitReached?: boolean; totalDocs?: number; pagingCounter?: number }
export type PlacementStatusBody = { docs?: Array<{ collection: string; id: DocId }>; slugs?: string[] }
export type PageTestStatus = { slug: string; name: string; status: Status; role: 'original' | 'version'; winner: boolean; armLabel: string; controlLabel?: string; winnerLabel?: string; winnerTitle?: string; winnerPath?: string; originalPath?: string; rollout: boolean; pagesReleased: boolean }
export type PlacementStatusResult = {
  docs: Record<string, {
    path: string | null
    /** With locale=all on a collection with localized status, path is the default locale's entry. */
    pathsByLocale?: Record<string, string | null>
    tests: PageTestStatus[]
  }>
  slugs: Record<string, { missing: true } | { deleted: true } | { name: string; status: Status; kind: ExperimentKind; arms: Array<{ key: string; label: string; slot?: string }>; winnerArm?: string; discarded?: boolean; rollout: boolean }>
}

export type WrapBlockBody = { collection: string; id: DocId; field: string; blockId: string; experiment: string }

/** Current visitor effect of deleting a draft or archived test; independent of its stored content report. */
export type DeleteImpactResult = { effect: 'none' } | {
  effect: 'block'
  controlLabel: string; unreadablePages: number; pageCount: number
  placements: Array<{ collection: string; id: DocId; title: string; path: string | null; locales?: string[]; allLocales?: true;
    before: { key: string; label: string }; after: { key: string; label: string } }>
} | { effect: 'page'; winnerPath: string; addresses: string[]; afterPaths?: Record<string, string> }

export type CopyPagePlan = { title: string; path: string; phase: number; updatedAt: string; originalId: DocId; originalUpdatedAt: string }
export type CopyPageResult = { doc: Record<string, unknown>; copy: { id: DocId; title: string; path: string; editorUrl: string } }
