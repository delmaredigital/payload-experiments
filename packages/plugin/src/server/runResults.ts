import { asymmetricGoal, goalContent, goalPlacementDetail, LEGACY_FAIRNESS } from '../goals/fairness.js'
import type { Arm } from '../types/contracts.js'
import { XpAnalysisError } from '../errors.js'
import { canonicalHealth, mergePageHealth, rapidBrowserEvents } from '../results/health.js'
import { safeError } from '../log.js'
import { createLocalReq, type Payload } from 'payload'
import type { MetricUnavailableReason } from '../types/reasons.js'
import type { Snapshot } from '../types/snapshot.js'
import type { DocId } from '../types/contracts.js'
import type { ResolvedOptions } from '../types/contracts.js'
import { dueScheduledStops, resultsCandidates, resultsExecutor, writeSnapshots, type ResultsCandidate } from '../db/snapshots.js'
import { sweepEvents } from '../db/sweep.js'
import { armMismatchCount, identityRows, metricEventRows, phaseExposureRows, rolloutExposureRows } from '../db/results.js'
import type { Executor } from '../db/executor.js'
import { raceDeadline, ResultsBudgetError, RESULTS_TIMEOUT_MARGIN_MS } from '../db/executor.js'
import { analysePhase, type MetricUnitData } from '../results/analyse.js'
import { firstExposures, perUnitValues, timestampMs, type ExposedUnit, type MetricEvent } from '../results/aggregate.js'
import { rolloutAnalysisUnits } from '../results/rolloutUnits.js'
import { creditUserEvents, eligibleIdentityLinks } from '../results/identityCredit.js'
import { stopScheduledExperiment } from '../transitions/stop.js'

type UnavailableMetric = { experimentId: DocId; phase: number; metricId: DocId; reason: MetricUnavailableReason }

function* convertingUnits(units: ReadonlyMap<string, ExposedUnit>, values: ReadonlyMap<string, number>,
  ages: ReadonlyMap<string, { ts: number; unitAgeMs: number }>) {
  for (const [id, value] of values) {
    if (value > 0) yield { arm: units.get(id)!.arm, unitAgeMs: ages.get(id)?.unitAgeMs }
  }
}

async function analyseCandidate(exec: Executor, candidate: ResultsCandidate, options: ResolvedOptions, now: Date, deadline: number, unavailableMetrics: UnavailableMetric[], logger: Payload['logger']) {
  const { phase } = candidate
  // Rollout assignment preserves the original test ranges, but its SRM compares
  // only the shipped group against holdout with weights {100-h, h}.
  const analysisPhase = phase.phaseKind === 'rollout' ? { ...phase, arms: phase.arms.map(arm => ({ ...arm,
    weight: arm.kind === 'holdout' ? candidate.testArms.at(-1)!.weight : 100 - candidate.testArms.at(-1)!.weight,
  })) } : phase
  const to = new Date(Math.min(+now, phase.endedAt == null ? Infinity : timestampMs(phase.endedAt),
    phase.schedule?.endAt ? timestampMs(phase.schedule.endAt) : Infinity))
  const query = { experimentId: phase.experiment, phase: phase.phase, startedAt: phase.startedAt, endedAt: to,
    schedule: phase.schedule, pauses: phase.pauses }
  const exposed = firstExposures(await phaseExposureRows(exec, query), { endedAt: to })
  let units = exposed.units
  if (phase.phaseKind === 'rollout') {
    const eligible = rolloutAnalysisUnits({ exposuresAllPhases: await rolloutExposureRows(exec, { experimentId: phase.experiment, respectPhaseEnds: true, now: to }), rolloutPhase: phase.phase,
      seed: phase.seed, testWeights: candidate.testArms.map(arm => arm.weight),
      coverage: candidate.layerSlug ? 1 : phase.allocation / 100,
      ...(candidate.layerSlug && candidate.layerSlices?.length ? { layer: { slug: candidate.layerSlug, slices: candidate.layerSlices } } : {}),
    })
    units = new Map([...units].filter(([id]) => eligible.has(id)))
  }
  const comparedArms = new Set(analysisPhase.arms.filter(arm => phase.phaseKind === 'rollout' || arm.kind !== 'holdout').map(arm => arm.key))
  // An age on an exposure is only written by browser ingestion, including
  // browser-side manual exposures. Server-recorded exposures have unknown age.
  let rapidActivity = rapidBrowserEvents(comparedArms, units.values())
  const ids = [...units.keys()]
  const identities = candidate.unitType === 'visitor' ? await identityRows(exec, { anonymousIds: ids }) : []
  const userIds = [...new Set(identities.map(identity => identity.userId))]
  const linked = new Set(userIds)
  const identityConflicts = new Set<string>()
  const userByVisitor = new Map(identities.map(identity => [identity.anonymousId, identity.userId]))
  const linksByUser = new Map<string, typeof identities>()
  for (const identity of identities) {
    const links = linksByUser.get(identity.userId) ?? []
    links.push(identity)
    linksByUser.set(identity.userId, links)
  }
  // Last arm credited per user: enough to detect that a user's credited events span arms (a conflict).
  const creditedArms = new Map<string, string>()
  const noteCredit = (userId: string, unitId: string) => {
    const arm = units.get(unitId)?.arm
    if (arm === undefined) return
    const previous = creditedArms.get(userId)
    if (previous !== undefined && previous !== arm) identityConflicts.add(userId)
    creditedArms.set(userId, arm)
  }
  const credit = (events: Array<MetricEvent & { userId?: string | null }>, userKeyed: boolean): MetricEvent[] => {
    if (candidate.unitType === 'user') return events.map(event => ({ ...event, unitId: event.userId ?? event.unitId }))
    // §8.3's earliest exposed linked visitor applies only when the event has no
    // exposed unit of its own. A visitor-keyed event stays on its own exposed
    // browser even if an earlier linked browser saw another arm or is ineligible.
    const direct = userKeyed ? [] : events.filter(event => units.has(event.unitId) || event.userId == null || !linked.has(event.userId))
    const userEvents = events.filter(event => userKeyed || !units.has(event.unitId) && event.userId != null && linked.has(event.userId))
      .map(event => ({ ...event, userId: String(event.userId ?? event.unitId) }))
    const credited = creditUserEvents(units, identities, userEvents, userId => identityConflicts.add(userId)).events
    for (const event of direct) if (event.userId != null && linked.has(event.userId)) {
      noteCredit(event.userId, event.unitId)
      // Keep the eligible-link diagnostic when direct credit bypasses the helper.
      const arms = new Set(eligibleIdentityLinks(linksByUser.get(event.userId)!, event.ts).map(link => units.get(link.anonymousId)!.arm))
      arms.add(units.get(event.unitId)!.arm)
      if (arms.size > 1) identityConflicts.add(event.userId)
    }
    for (const event of credited) noteCredit(userByVisitor.get(event.unitId)!, event.unitId)
    return [...direct, ...credited]
  }
  const metricData: MetricUnitData[] = []
  for (const definition of phase.metricDefinitions) {
    try {
      if (Date.now() >= deadline) throw new ResultsBudgetError()
      const kind = definition.kind
      const windowHours = phase.analysis.attributionWindowHours ?? definition.attributionWindowHours ?? 168
      const from = new Date([...units.values()].reduce((earliest, unit) => Math.min(earliest, +unit.firstTs), timestampMs(phase.startedAt)))
      const preFrom = new Date(+from - 14 * 86_400_000)
      const storedEvents = definition.source.startsWith('events:') || definition.source.startsWith('click:')
      const readAge = storedEvents && definition.role === 'primary' && !rapidActivity
      let events: MetricEvent[], covariates: Map<string, number> | undefined
      if (storedEvents) {
        const eventName = definition.source.startsWith('click:') ? definition.source : definition.source.slice(7)
        if (!definition.source.startsWith('click:') && !options.eventSources?.some(source => source.name === eventName)) throw new XpAnalysisError('source-unavailable')
        const read = async (start: Date) => {
          if (candidate.unitType === 'user') return metricEventRows(exec, { eventName, userIds: ids, from: start, to, readAge })
          const direct = await metricEventRows(exec, { eventName, unitIds: ids, from: start, to, readAge, forVisitors: true })
          const signedIn = await metricEventRows(exec, { eventName, userIds, from: start, to, readAge, forVisitors: true })
          // The two lookups overlap when a linked user's own browser was exposed.
          return [...direct, ...signedIn.filter(event => !units.has(event.unitId))]
        }
        events = credit(await read(phase.analysis.cuped === 'auto' ? preFrom : from), false)
        if (phase.analysis.cuped === 'auto') {
          const preUnits = new Map([...units].map(([id, unit]) => [id, { arm: unit.arm, firstTs: new Date(+unit.firstTs - 14 * 86_400_000) }]))
          covariates = perUnitValues(preUnits, events, { kind, windowHours: 14 * 24 })
        }
      } else {
        const source = options.metricSources?.find(source => source.id === definition.source)
        if (!source || source.kind !== kind || definition.keyedBy && source.keyedBy !== definition.keyedBy) throw new XpAnalysisError('source-unavailable')
        const userKeyed = source.keyedBy === 'user' && candidate.unitType === 'visitor'
        if (candidate.unitType === 'user' && source.keyedBy !== 'user') throw new XpAnalysisError('unit-type-unavailable')
        const sourceIds = userKeyed ? userIds : ids
        events = credit(await raceDeadline(deadline, () => source.query({ from, to, unitIds: sourceIds })), userKeyed)
        if (phase.analysis.cuped === 'auto' && source.covariate) {
          const userUnits = new Map<string, { unitId: string; firstExposureTs: Date }>()
          if (userKeyed) for (const link of identities) {
            const unit = units.get(link.anonymousId)
            if (!unit) continue
            // Hosts aggregate pre-period values in SQL; per-event rows over 14 days would break the one-row-per-unit contract and multiply host traffic.
            // CUPED only reduces variance: mis-credited pre-exposure values add noise, but cannot bias the effect because they are independent of assignment.
            if (!eligibleIdentityLinks([link], unit.firstTs).length) continue
            const previous = userUnits.get(link.userId)
            if (!previous || +unit.firstTs < +previous.firstExposureTs
              || +unit.firstTs === +previous.firstExposureTs && link.anonymousId < previous.unitId) {
              userUnits.set(link.userId, { unitId: link.anonymousId, firstExposureTs: unit.firstTs })
            }
          }
          const sourceUnits = userKeyed
            ? [...userUnits].map(([unitId, unit]) => ({ unitId, firstExposureTs: unit.firstExposureTs }))
            : [...units].map(([unitId, unit]) => ({ unitId, firstExposureTs: new Date(timestampMs(unit.firstTs)) }))
          const pre = await raceDeadline(deadline, () => source.covariate!({ units: sourceUnits, lookbackDays: 14 }))
          if (pre.some(row => !Number.isFinite(row.value))) throw new XpAnalysisError('non-finite-covariates')
          covariates = new Map(pre.flatMap(row => {
            const unitId = userKeyed ? userUnits.get(row.unitId)?.unitId : row.unitId
            return unitId === undefined ? [] : [[unitId, row.value] as const]
          }))
        }
      }
      if (events.some(event => !Number.isFinite(event.value))) throw new XpAnalysisError('non-finite-values')
      // The click-goal delta supersedes whole-phase attribution for mid-test adds.
      // Retain pre-period events for CUPED above; exclude them from the outcome.
      const outcomeEvents = definition.source.startsWith('click:') && definition.addedAt
        ? events.filter(event => timestampMs(event.ts) >= timestampMs(definition.addedAt!)) : events
      const ages = new Map<string, { ts: number; unitAgeMs: number }>()
      const values = perUnitValues(units, outcomeEvents, {
        kind, windowHours, endedAt: to,
        onAttributed: readAge ? (event, ts) => {
          if (event.unitAgeMs === undefined) return
          const previous = ages.get(event.unitId)
          if (!previous || ts < previous.ts || (ts === previous.ts && event.unitAgeMs > previous.unitAgeMs)) {
            ages.set(event.unitId, { ts, unitAgeMs: event.unitAgeMs })
          }
        } : undefined,
      })
      if (ages.size) rapidActivity = rapidBrowserEvents(comparedArms, convertingUnits(units, values, ages))
      metricData.push({ metricId: definition.metricId, values, ...(covariates ? { covariates } : {}) })
    } catch (error) {
      let reason: MetricUnavailableReason = error instanceof ResultsBudgetError ? 'budget' : 'source-failed'
      if (error instanceof XpAnalysisError) {
        switch (error.code) {
          case 'source-unavailable':
          case 'unit-type-unavailable':
          case 'non-finite-values':
          case 'non-finite-covariates': reason = error.code; break
        }
      }
      logger.error({ err: safeError(error), experimentId: phase.experiment, metricId: definition.metricId }, 'Experiment metric source failed')
      metricData.push({ metricId: definition.metricId, values: new Map(), unavailable: reason })
      if (unavailableMetrics.length < 100) unavailableMetrics.push({ experimentId: phase.experiment, phase: phase.phase, metricId: definition.metricId, reason })
      if (error instanceof ResultsBudgetError || Date.now() >= deadline) throw new ResultsBudgetError()
    }
  }
  const currentStatus = candidate.status === 'paused' ? 'running' : candidate.status // 0.5 T3/T8 refines
  const status = phase.endedAt != null || currentStatus === 'archived' ? 'stopped' : currentStatus
  const snapshot = analysePhase({ phase: analysisPhase, now, units, metricData, status,
    onMetricError: (error, metricId) => logger.error({ err: safeError(error), experimentId: phase.experiment, metricId }, 'Experiment metric analysis failed'),
    excludedMultiArm: exposed.excludedMultiArm, armMismatch: await armMismatchCount(exec, query),
    identityConflictShare: userIds.length ? identityConflicts.size / userIds.length : 0,
    ...(phase.phaseKind === 'rollout' ? {
      winnerArm: phase.arms.find(arm => arm.kind !== 'holdout')!.key,
      controlLabel: candidate.testArms.find(arm => arm.kind === 'control')?.label,
    } : {}),
  })
  if (rapidActivity) (snapshot.health ??= []).push({ code: 'rapid-browser-events' })
  return snapshot
}

export async function runResults(payload: Payload, { budgetMs = 20_000, experimentId, sweep = true }: { budgetMs?: number; experimentId?: DocId; sweep?: boolean } = {}): Promise<{
  ran: number; skipped: number; failed: number; swept: number; processedIds: DocId[]; budgetExhausted: boolean; unavailableMetrics?: UnavailableMetric[]; sweepAttempted?: boolean
}> {
  if (!Number.isFinite(budgetMs) || budgetMs < 0) throw new RangeError('budgetMs must be finite and nonnegative')
  const started = Date.now(), deadline = started + budgetMs, now = new Date(started)
  const summary = { ran: 0, skipped: 0, failed: 0, swept: 0, processedIds: [] as DocId[], budgetExhausted: false, unavailableMetrics: [] as UnavailableMetric[], sweepAttempted: false }
  if (budgetMs === 0) return { ...summary, budgetExhausted: true }
  const options = payload.config.custom?.xp as ResolvedOptions
  const retentionDays = options.events?.retentionDays ?? 180
  // Reserve up to one second (25% of short runs) for retention, even when host
  // code never settles. The safety margin also leaves time to return the summary.
  const analysisDeadline = deadline - (sweep ? Math.min(1000, budgetMs / 4) : 0) - RESULTS_TIMEOUT_MARGIN_MS
  const exec = resultsExecutor(payload, () => analysisDeadline - Date.now())
  let candidates: ResultsCandidate[] = []
  const failedStops = new Set<string>()
  try {
    const due = await dueScheduledStops(exec, now.toISOString(), experimentId)
    for (const { id, phase } of due) {
      if (Date.now() >= analysisDeadline) throw new ResultsBudgetError()
      try {
        const req = await raceDeadline(analysisDeadline, () => createLocalReq({}, payload))
        await stopScheduledExperiment(req, { experimentId: id, phase, dueBy: now, deadline: analysisDeadline })
      } catch (error) {
        if (error instanceof ResultsBudgetError) throw error
        // Leave this round out until its exact cutoff can be committed.
        failedStops.add(String(id))
        summary.skipped++
        summary.failed++
        payload.logger.error({ err: safeError(error), experimentId: id }, 'Scheduled experiment stop failed')
      }
    }
    candidates = await resultsCandidates(exec, { cutoff: new Date(started - retentionDays * 86_400_000).toISOString(), experimentId })
  } catch (error) {
    summary.skipped++
    if (!(error instanceof ResultsBudgetError)) summary.failed++
    summary.budgetExhausted = error instanceof ResultsBudgetError
    payload.logger.error({ err: safeError(error), experimentId }, 'Experiment scheduling failed')
  }
  // Analysis precedes health-only refreshes, then oldest phase snapshots first;
  // grouping keeps each experiment's phases together with that priority.
  const experiments = new Map<DocId, ResultsCandidate[]>()
  for (const candidate of candidates) {
    if (timestampMs(candidate.phase.startedAt) > +now) continue
    const id = candidate.phase.experiment
    // A scheduled round can still be canceled and must have no results before go-live.
    if (failedStops.has(String(id)) || timestampMs(candidate.phase.startedAt) > started) continue
    experiments.set(id, [...(experiments.get(id) ?? []), candidate])
  }
  let remaining = experiments.size
  for (const [id, phases] of experiments) {
    if (Date.now() >= analysisDeadline) { summary.budgetExhausted = true; summary.skipped += remaining; break }
    remaining--
    try {
      const snapshots: Snapshot[] = []
      for (const phase of phases) {
        if (Date.now() >= analysisDeadline) throw new ResultsBudgetError()
        // Health refreshes must not reopen inference after the late-beacon grace.
        snapshots.push(phase.frozenSnapshot ? { ...phase.frozenSnapshot, computedAt: now.toISOString() }
          : await analyseCandidate(exec, phase, options, now, analysisDeadline, summary.unavailableMetrics, payload.logger))
      }
      if (Date.now() >= analysisDeadline) throw new ResultsBudgetError()
      const current = phases.find(candidate => candidate.phase.phase === candidate.currentPhase
        && (candidate.status === 'running' || candidate.status === 'decided'))
      if (current) {
        const req = await raceDeadline(analysisDeadline, () => createLocalReq({}, payload))
        const health: NonNullable<import('../types/snapshot.js').Snapshot['health']> = []
        // Decided tests serve only the winner and Original, including rollouts.
        const arms = current.phase.phaseKind === 'rollout'
          ? [...current.phase.arms.filter(arm => arm.kind !== 'holdout'), ...current.testArms.filter(arm => arm.kind === 'control')]
          : current.testArms.filter(arm => arm.kind !== 'holdout'
            && (current.status !== 'decided' || arm.kind === 'control' || arm.key === current.winnerArm))
        const targets = new Set((current.kind === 'page' ? arms : []).flatMap(arm => arm.pageTarget ? [arm.pageTarget] : []))
        for (const path of targets) {
          let published = false, found = false, unchecked = false
          for (const collection of current.pageCollection ? options.pages?.collections.filter(entry => entry.slug === current.pageCollection) ?? [] : options.pages?.collections ?? []) {
            try {
              const page = await raceDeadline(analysisDeadline, () => collection.findByPath(path, req))
              found ||= page != null
              published ||= page?.published === true
            } catch (error) {
              if (error instanceof ResultsBudgetError) throw error
              payload.logger.error({ err: safeError(error), experimentId: id }, 'Experiment version page lookup failed')
              unchecked = true
            }
          }
          if (!published) health.push({ code: !found && (unchecked || !options.pages?.collections.length) ? 'version-page-unchecked' : 'version-page-unavailable', path })
        }
        const clicks = current.phase.metricDefinitions.filter(metric => metric.source.startsWith('click:'))
        const content = clicks.length ? await raceDeadline(analysisDeadline, () => goalContent(req, options, {
          id, slug: current.slug ?? String(id), kind: current.kind ?? 'code', arms: arms as Arm[], pageCollection: current.pageCollection,
        }, current.testPlacementDocs ?? null)) : undefined
        const goals = clicks.filter(metric => content && asymmetricGoal(content, metric.source, arms)).map(metric => ({ code: 'goal-in-some-versions' as const, metricId: metric.metricId, name: metric.name }))
        const unchecked = (content?.unchecked ?? []).map(placement => ({ code: 'placement-unchecked' as const, detail: goalPlacementDetail(placement) }))
        for (const [index, snapshot] of snapshots.entries()) {
          const previous = phases[index]!.previousHealth ?? phases[index]!.frozenSnapshot?.health ?? []
          const unjudged = previous.filter(row => row.code === 'goal-in-some-versions'
            && content && content.unchecked.length > 0
            && clicks.some(metric => metric.metricId === row.metricId && !asymmetricGoal(content, metric.source, arms)))
          const roundHealth = snapshot.health?.filter(row => row.code !== 'placement-unchecked' && row.code !== 'goal-in-some-versions'
            && row.code !== 'version-page-unchecked' && row.code !== 'version-page-unavailable') ?? []
          snapshot.health = mergePageHealth(unjudged, [...health, ...goals, ...unchecked, ...roundHealth])
          if (content?.skipped && current.kind === 'block') snapshot.goalFairnessNotice = LEGACY_FAIRNESS
          else delete snapshot.goalFairnessNotice
        }
      }
      if (Date.now() >= analysisDeadline) throw new ResultsBudgetError()
      // New read failures alone do not rewrite frozen inference. Recovery must
      // clear an unchecked row stored alongside a real health change.
      const changed = snapshots.filter((snapshot, index) => {
        const frozen = phases[index]!.frozenSnapshot
        if (!frozen || canonicalHealth(snapshot, true) !== canonicalHealth(frozen, true)) return true
        const freshUnchecked = new Set((snapshot.health ?? []).filter(row => row.code === 'placement-unchecked')
          .map(row => canonicalHealth({ health: [row] })))
        return (frozen.health ?? []).some(row => row.code === 'placement-unchecked'
          && !freshUnchecked.has(canonicalHealth({ health: [row] })))
      })
      // Unchanged health is a successful refresh with nothing to write.
      if (!changed.length) { summary.ran++; continue }
      await writeSnapshots(exec, changed)
      summary.ran++
      if (summary.processedIds.length < 100) summary.processedIds.push(id)
    } catch (error) {
      summary.skipped++
      if (!(error instanceof ResultsBudgetError)) summary.failed++
      summary.budgetExhausted ||= error instanceof ResultsBudgetError
      payload.logger.error({ err: safeError(error), experimentId: id }, 'Experiment results failed')
    }
  }
  if (sweep) {
    summary.sweepAttempted = true
    const sweepDeadline = deadline - RESULTS_TIMEOUT_MARGIN_MS
    try {
      const sweepExec = resultsExecutor(payload, () => sweepDeadline - Date.now())
      summary.swept = await sweepEvents(sweepExec, { now, retentionDays, shouldContinue: () => Date.now() < sweepDeadline, logger: payload.logger })
    } catch (error) {
      if (!(error instanceof ResultsBudgetError)) summary.failed++
      summary.budgetExhausted ||= error instanceof ResultsBudgetError
      payload.logger.error({ err: safeError(error) }, 'Experiment retention sweep failed')
    }
  }
  summary.budgetExhausted ||= Date.now() >= deadline
  return summary
}
