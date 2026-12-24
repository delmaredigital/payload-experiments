import { isCohortTimeout, withCohortTimeout } from '../db/cohorts.js'
import { isCohortRule } from '../cohorts/rule.js'
import { checkCohorts, isCohortReadiness } from '../cohorts/readiness.js'
import { freezeCohortTargeting, loadCohortFacts } from '../cohorts/readinessData.js'
import { buildStartCohorts, cohortBuildTimeout } from '../cohorts/build.js'
import { resultsExecutor } from '../db/snapshots.js'
import { COHORT_COPY } from '../testSurface/copy/cohorts.js'
import { withSlotsFor } from '../arms/model.js'
import { nestedPlacementNames, nameNestedPlacements } from './nestedPlacementNames.js'
import { nestedTestCopy } from '../puck/nestedTestCopy.js'
import { goalContent } from '../goals/fairness.js'
import { browserWritableMetric } from '../events/writable.js'
import { detached } from './placementInteractions.js'
import type { PayloadRequest } from 'payload'
import { lockAndRescanPlacements, placementInteractions } from './placementInteractions.js'
import { lockPagePaths } from '../db/locks.js'
import { lockMetricsForFreeze } from '../db/metricUsage.js'
import { COHORT_START_BUDGET_MS, DEFAULT_SEQUENTIAL_TUNING_PARAMETER } from '../constants.js'
import { claimSlices } from '../db/slices.js'
import { READINESS_COPY, asymmetricGoalsCopy, firstStartOnlyCopy, sameAddressCopy, interactingTestsCopy, pageInUseCopy, scheduleOccupancyCopy, unpublishedPageCopy } from '../testSurface/copy/readiness.js'
import { GROUP_LABELS } from '../testSurface/copy/arms.js'
import { controlVersionLabel } from '../labels/arms.js'
import { XpRefusal } from '../errors.js'
import { isOpValid } from '../targeting/ops.js'
import { newSeed } from '../runtime/seed.js'
import type { DocId, ResolvedOptions } from '../types/contracts.js'
import type { RefusalCode, StartExperimentFirstStartDetail } from '../types/endpoints.js'
import { checkStart, pageTargetPaths, relationshipId, type StartExperiment } from './checkStart.js'
import { withTransition } from './kernel.js'
import { latestPhaseNumber, requireCurrentRound, writePhaseRecord } from './phaseRecord.js'
import { loadStartInputsBatch, readStartInputExperiment, unpublishedPageTargets } from './preflightData.js'
import { resolveCaps, type MetricDefinition } from './resolveCaps.js'
import { readStartState } from './startReads.js'
import { assertNoOverlap } from './assertNoOverlap.js'
import { claimRange } from '../schedule/ranges.js'
import { isValidTimeZone } from '../schedule/activeTime.js'
import type { ExperimentSchedule } from '../schedule/types.js'

export type TransitionExperiment = StartExperiment & Record<string, unknown> & {
  seed?: string; layerSlices?: number[] | null
  claimFrom?: string | null; claimTo?: string | null; startedAt?: string | null
  pausedAt?: string | null
}
export async function readExperiment(req: PayloadRequest, id: DocId): Promise<TransitionExperiment> {
  // §7.8: internal lookup serves the authorised transition write. Preserve
  // admin-only analysis.method/kind for freezing; return access-filtered docs.
  const { docs } = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: true, depth: 0, limit: 1, where: { id: { equals: id } } })
  if (!docs[0]) throw new XpRefusal('not-found', 'Experiment not found', undefined, 404)
  return docs[0] as unknown as TransitionExperiment
}
export function refuse(code: RefusalCode, detail?: unknown, controlLabel?: string): never {
  const groupLabel = (key: keyof typeof GROUP_LABELS) => key === 'control' ? controlVersionLabel(controlLabel) : GROUP_LABELS[key]
  const messages: Partial<Record<RefusalCode, string>> = {
    'cohort-source-invalid': COHORT_COPY.invalid,
    'cohort-cycle': COHORT_COPY.cycle,
    'cohort-source-open': COHORT_COPY.open,
    'cohort-lookup-missing': COHORT_COPY.lookup,
    'cohort-build-timeout': COHORT_COPY.timeout,
    'nested-tests': nestedTestCopy.readiness(detail),
    'goal-in-some-versions': asymmetricGoalsCopy(detail),
    'placements-changed': "This test's pages changed while it was starting. Try again.",
    'page-busy': "One of this test's pages is being saved right now. Try again in a moment.",
    'interacting-tests': (() => { const d = (detail as Array<{ path: string; status: string; name: string; version: boolean }> | undefined)?.[0]; return d ? interactingTestsCopy(d.path, d.status, d.name, d.version) : 'Finish one of the tests first.' })(),
    'unknown-collection': "That page type isn't set up for tests.",
    'placement-removed': READINESS_COPY.placementRemoved,
    'page-in-use': pageInUseCopy((detail as { paths?: string[] } | undefined)?.paths?.[0] ?? 'this page'),
    'version-same-address': (() => { const d = detail as { arm: keyof typeof GROUP_LABELS; otherArm: keyof typeof GROUP_LABELS; path: string } | undefined; return sameAddressCopy(groupLabel(d?.arm ?? 'variantA'), groupLabel(d?.otherArm ?? 'control'), d?.path ?? 'this address') })(),
    'page-target-unpublished': unpublishedPageCopy(typeof detail === 'string' ? detail : 'This page'),
    'invalid-status': 'This action is not available in the current status.',
    'stale-draft': 'The experiment changed. Review it again before starting.',
    'flag-point-busy': 'Another experiment is running or decided on this flag point.',
    'layer-full': 'There is not enough room in this layer.',
    'allocation-lower': 'Allocation can only increase while running. Stop and start a new round to lower it.',
    'invalid-body': 'Check the experiment settings and try again.',
    'not-decided': 'This test has no standing winner.',
    'entry-not-found': 'That page is not in the report.',
    'entry-ok': 'That page was already updated.',
    'entry-dismissed': 'That page was already dismissed.',
    'entry-not-dismissed': 'That page is not dismissed.',
    'not-live': scheduleOccupancyCopy.notLive,
    'not-pausable': scheduleOccupancyCopy.notPausable,
    paused: scheduleOccupancyCopy.paused,
    'reschedule-past': scheduleOccupancyCopy.reschedulePast,
    'schedule-started': scheduleOccupancyCopy.scheduleStarted,
  }
  const conflict = ['cohort-build-timeout', 'page-busy', 'placements-changed', 'interacting-tests', 'invalid-status', 'stale-draft', 'stale-edit', 'page-in-use', 'flag-point-busy', 'layer-full', 'allocation-lower', 'not-decided', 'entry-ok', 'entry-dismissed', 'entry-not-dismissed',
    'not-live', 'not-pausable', 'paused', 'schedule-started'].includes(code)
  throw new XpRefusal(code, messages[code] ?? 'The experiment is not ready to start.', detail, code === 'entry-not-found' ? 404 : conflict ? 409 : 422)
}
export async function updateExperiment(req: PayloadRequest, id: DocId, data: Record<string, unknown>, system = false) {
  // §7.8: an authorized manager transition, trusted system Start or scheduled Stop writes locked plugin fields.
  const updated = await req.payload.update({ collection: 'xp-experiments', req, id, data, overrideAccess: true })
  if (system) return updated
  const { docs } = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: false, depth: 0, limit: 1, where: { id: { equals: id } } })
  if (!docs[0]) throw new XpRefusal('not-found', 'Experiment not found', undefined, 404)
  return docs[0]
}

function scheduleForStart(value: StartExperiment['schedule'], defaultZone: string | undefined, now: Date): ExperimentSchedule | undefined {
  const { startAt, endAt, timeZone, windows } = value ?? {}
  // Payload stores no array rows for both omitted and empty windows.
  if (startAt == null && endAt == null && !windows?.length) return undefined
  const zone = timeZone || defaultZone
  const invalid = (field: string, message: string): never => {
    throw new XpRefusal('schedule-invalid', message, { field: `schedule.${field}` }, 422)
  }
  if (!zone || !isValidTimeZone(zone)) return invalid('timeZone', scheduleOccupancyCopy.timeZone)
  const start = startAt == null ? +now : Date.parse(startAt)
  if (!Number.isFinite(start)) return invalid('startAt', scheduleOccupancyCopy.invalidStart)
  if (endAt != null && !(Date.parse(endAt) > Math.max(+now, start))) return invalid('endAt', scheduleOccupancyCopy.pastEnd)
  if (windows?.some(window => !window.days?.length)) return invalid('windows', scheduleOccupancyCopy.windows)
  return { startAt: startAt ?? undefined, endAt: endAt ?? undefined, timeZone: zone, windows: windows ?? [] }
}

async function prepareStart<TUser extends { id: DocId }>(
  req: PayloadRequest, options: ResolvedOptions<TUser>, before: TransitionExperiment, system: boolean,
) {
  // Start checks occupancy on the locked transaction. Preflight shows advisory readiness.
  const input = (await loadStartInputsBatch(req, options, [before], false, system, { checkOccupancy: false, readCohorts: false })).get(String(before.id))
  if (!input) throw new XpRefusal('not-found', 'Experiment not found', undefined, 404)
  const full = await readExperiment(req, before.id)
  if (full.updatedAt !== before.updatedAt) refuse('stale-draft')
  // Review reads respect field access; internal writes must preserve hidden config.
  input.experiment = { ...before, kind: full.kind, analysis: full.analysis }
  // Warning-only codes always have ok: true. These exclusions narrow
  // ReadinessCode to RefusalCode, which intentionally excludes warnings.
  const failed = checkStart(input).find(check => !check.ok && !isCohortReadiness(check.code))
  if (failed && failed.code !== 'page-targets-unchecked' && failed.code !== 'make-content-unsupported') refuse(failed.code, failed.detail, before.arms.find(arm => arm.kind === 'control')?.label)
  const caps = await resolveCaps(input.metrics as MetricDefinition[], options.metricSources ?? [], new Date())
  return { input, caps }
}

export async function start<TUser extends { id: DocId }>(req: PayloadRequest, {
  experimentId, options, phase: expectedPhase, system = false, onlyIfNeverStarted = false,
}: { experimentId: DocId; options: ResolvedOptions<TUser>; phase?: number; system?: boolean; onlyIfNeverStarted?: boolean }) {
  const before = await readStartInputExperiment(req, experimentId, system) as TransitionExperiment | null
  if (!before) throw new XpRefusal('not-found', 'Experiment not found', undefined, 404)
  const { updatedAt } = before
  const prepared = await prepareStart(req, options, before, system).catch((error: unknown) => {
    if (!onlyIfNeverStarted && expectedPhase === undefined) throw error
    // Conditional Start checks the locked document before reporting a preflight failure.
    return { error }
  })
  const kind = 'error' in prepared ? before.kind : prepared.input.experiment.kind
  const { result: { doc, detail }, revision } = await withTransition(req, {
    experimentId, layerId: relationshipId(before.layer), flagPointId: kind === 'flag' ? before.flagPoint : undefined, requireOwnedTransaction: system,
  }, async ({ req, exec }) => {
    const current = await readExperiment(req, experimentId)
    // A concurrent Start or Stop must yield the locked status before considering a stale snapshot.
    const lastPhase = current.phase || await latestPhaseNumber(req, experimentId)
    if (onlyIfNeverStarted && (current.status !== 'draft' || lastPhase !== 0)) {
      const detail: StartExperimentFirstStartDetail = { status: current.status, phase: lastPhase }
      throw new XpRefusal('first-start-only', firstStartOnlyCopy(current.status), detail, 409)
    }
    requireCurrentRound(expectedPhase, current.phase)
    if (current.updatedAt !== updatedAt) refuse('stale-draft')
    if (current.status !== 'draft' && current.status !== 'stopped') refuse('invalid-status')
    if ('error' in prepared) throw prepared.error
    const { input, caps } = prepared
    if (current.kind === 'page') await lockPagePaths(exec, pageTargetPaths(current.arms))
    const at = new Date()
    const schedule = scheduleForStart(current.schedule, options.timeZone, at)
    const claim = claimRange({ startedAt: at, schedule })
    const startedAt = new Date(Math.max(+at, +claim.from)).toISOString()
    const scheduled = +claim.from > +at
    const previousArms = current.arms
    const inheritedTimeZone = schedule && schedule.timeZone !== current.schedule?.timeZone ? schedule.timeZone : undefined
    await assertNoOverlap(exec, { ...current, layerSlices: undefined }, claim)
    const controlLabel = current.arms.find(arm => arm.kind === 'control')?.label
    let placementDocs: import('../db/placements.js').PlacementDoc[] | undefined
    if (current.kind === 'block') {
      const rescan = await lockAndRescanPlacements(req, exec, options, current, input.placements ?? [], { system })
      placementDocs = rescan.docs
      const failure = checkStart({ ...input, experiment: current, placements: nameNestedPlacements(rescan.placements, await nestedPlacementNames(req, rescan.placements, system)) }).find(check => !check.ok && !isCohortReadiness(check.code))
      if (failure && failure.code !== 'page-targets-unchecked' && failure.code !== 'make-content-unsupported') refuse(failure.code, failure.detail, controlLabel)
    }
    if (current.kind === 'page') {
      const conflicts = await placementInteractions(req, exec, options, current, pageTargetPaths(current.arms), system)
      if (conflicts.length) refuse('interacting-tests', conflicts)
      if (options.pages) {
        // The page guard takes the same path locks, so a delete, unpublish or rename that committed
        // while Start waited is visible now. Read it on a detached request (committed state, outside
        // this transaction): a refused host read must not kill the transition (CORE-21).
        // (the make-content pattern: drop the transaction id for the reads, restore it after).
        const transactionID = req.transactionID
        delete req.transactionID
        let unpublished: string[]
        try {
          unpublished = await unpublishedPageTargets(req, options, current)
        } finally { req.transactionID = transactionID }
        if (unpublished.length) refuse('page-target-unpublished', unpublished[0])
      }
    }
    if (current.kind === 'flag' && current.flagPoint) {
      const point = options.flagPoints!.find(point => point.id === current.flagPoint)!
      const state = await readStartState(req, system)
      const defaults = state.flagDefaults as Record<string, { params: Record<string, unknown> }> | undefined
      current.arms = current.arms.map(arm => arm.kind === 'control' ? { ...arm, params: defaults?.[point.id]?.params ?? point.defaultParams } : arm)
      const recheck = checkStart({ ...input, experiment: current }).find(check => !check.ok && !isCohortReadiness(check.code))
      if (recheck && recheck.code !== 'page-targets-unchecked' && recheck.code !== 'make-content-unsupported') refuse(recheck.code, recheck.detail, controlLabel)
    }
    if (input.metrics.some(metric => metric.source.startsWith('click:'))) {
      const content = await detached(req, () => goalContent(req, options, current, placementDocs))
      const failure = checkStart({ ...input, experiment: current, goalContent: content }).find(check => check.code === 'goal-in-some-versions' && !check.ok)
      if (failure) refuse('goal-in-some-versions', failure.detail)
    }
    const lockedMetrics = await lockMetricsForFreeze(exec, caps.definitions.map(metric => metric.id))
    if (!lockedMetrics) {
      throw new XpRefusal('stale-draft', 'A goal in this test was deleted. Review the goals before starting.', undefined, 409)
    }
    // Reachable: a slug/source change takes FOR NO KEY UPDATE, which a draft's FK check does not wait on.
    if (caps.definitions.some(metric => {
      const locked = lockedMetrics.find(row => String(row.id) === String(metric.id))!
      return locked.slug !== metric.slug || locked.source !== metric.source
    })) throw new XpRefusal('stale-draft', 'A goal changed. Review it again before starting.', undefined, 409)
    const cohortNow = new Date()
    if (current.targeting?.some(isCohortRule) && options.cohorts?.proxyLookup !== true) refuse('cohort-lookup-missing')
    const deadline = +cohortNow + COHORT_START_BUDGET_MS
    const frozen = !current.targeting?.some(isCohortRule) ? undefined
      : await withCohortTimeout(exec, deadline, async timed => {
        const facts = await loadCohortFacts(req, timed, current, options, system, cohortNow, deadline)
        const failure = checkCohorts(current, facts)[0]
        if (failure) refuse(failure.code, failure.detail)
        return freezeCohortTargeting(current, facts)
      }).catch(error => {
        if (isCohortTimeout(error)) throw cohortBuildTimeout([])
        throw error
      })
    const targeting = (frozen?.targeting ?? (current.targeting ?? []).filter(rule => !isCohortRule(rule))).map(rule => {
      if (isCohortRule(rule)) return rule
      const type = Object.hasOwn(options.attributeKeys ?? {}, rule.attribute) ? options.attributeKeys![rule.attribute]!.type : undefined
      const validValue = type === 'string' && ['in', 'nin'].includes(rule.op)
        ? Array.isArray(rule.value) && rule.value.length > 0 && rule.value.every(value => typeof value === 'string')
        : typeof rule.value === type && (type !== 'number' || Number.isFinite(rule.value))
      if (!type) refuse('undeclared-targeting-key', { attribute: rule.attribute })
      if (!isOpValid(type, rule.op) || !validValue) refuse('invalid-targeting-rule', { attribute: rule.attribute })
      return { ...rule, type }
    })
    if (frozen) {
      await buildStartCohorts(exec, frozen.rules, frozen.sources, { options, now: cohortNow,
        budgetMs: deadline - Date.now(), readExec: resultsExecutor(req.payload, () => deadline - Date.now()) })
    }
    const layerId = relationshipId(current.layer)
    const layerSlices = layerId === undefined ? [] : await claimSlices(exec, { layerId, experimentId, count: current.allocation, claim })
    const phase = lastPhase + 1
    const seed = newSeed()
    const definitions = caps.definitions.map(metric => ({ ...metric, metricId: metric.id, addedAt: startedAt,
      browserWritable: browserWritableMetric(metric.source, options),
      role: String(relationshipId(current.metrics?.primary)) === String(metric.id) ? 'primary'
        : current.metrics?.guardrails?.some(id => String(relationshipId(id)) === String(metric.id)) ? 'guardrail' : 'secondary',
    }))
    const arms = current.kind === 'block' ? withSlotsFor(current.arms, 'block') : current.arms
    // Cancel needs the editable values from just before Schedule, which may
    // differ from the frozen values of any earlier round.
    const beforeSchedule = scheduled && (current.kind === 'flag' || inheritedTimeZone) ? {
      ...(current.kind === 'flag' ? { arms: previousArms } : {}),
      ...(inheritedTimeZone ? { timeZone: current.schedule?.timeZone ?? null } : {}),
    } : undefined
    await writePhaseRecord(req, { experiment: experimentId, phase, phaseKind: 'test', seed, startedAt, arms,
      allocation: current.allocation, allocationChanges: [], targeting, metricDefinitions: definitions, ...(schedule ? { schedule } : {}), ...(placementDocs ? { placementDocs } : {}),
      analysis: { ...current.analysis, method: current.analysis?.method ?? 'sequential', alpha: 0.05,
        ...(beforeSchedule ? { beforeSchedule } : {}),
        sequentialTuningParameter: current.analysis?.sequentialTuningParameter ?? DEFAULT_SEQUENTIAL_TUNING_PARAMETER,
        cupedLookbackDays: 14, layerSlices,
        minSampleSizes: Object.fromEntries(definitions.map(metric => [metric.id, metric.minSampleSize ?? 150])),
        guardrailThresholds: Object.fromEntries(definitions.filter(metric => metric.role === 'guardrail').map(metric => [metric.id, metric.guardrailThreshold ?? 0.05])),
        bayesian: { ctw: 0.95, risk: 0.0125 },
      }, contentChanges: [],
    })
    const doc = await updateExperiment(req, experimentId, { status: 'running', phase, seed, startedAt, stoppedAt: null,
      pausedAt: null, pausedBy: null, pauseReason: null,
      ...(inheritedTimeZone ? { schedule: { ...current.schedule, timeZone: inheritedTimeZone } } : {}),
      claimFrom: claim.from.toISOString(), claimTo: claim.to?.toISOString() ?? null, layerSlices, arms }, system)
    return { doc, detail: caps.detail }
  })
  return { doc, revision: revision!, ...(detail.length ? { detail } : {}) }
}
