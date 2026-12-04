import type { FrozenCohortRule } from './rule.js'
import type { ResolvedOptions } from '../types/contracts.js'
import { inactiveIntervals } from '../schedule/activeTime.js'
import { timestampMs } from '../results/aggregate.js'
import { metricUnitValues, readUnitMetricEvents, unitValueContext } from '../results/unitValues.js'
import { LATE_BEACON_GRACE_MS, type ResultsPhase } from '../db/snapshots.js'
import { cohortExposureUnits, isCohortTimeout, readCohort, readCohortSource, replaceExposureCohort,
  replaceGoalCohort, withCohortTimeout, writeCohort, type CohortSource } from '../db/cohorts.js'
import { ResultsBudgetError, type Executor } from '../db/executor.js'
import { lockCohortErasure, lockCohorts, sortLockKeys } from '../db/locks.js'
import { XpRefusal } from '../errors.js'
import { COHORT_COPY } from '../testSurface/copy/cohorts.js'

export const DAY_MS = 86_400_000

export function cohortClosed(phase: ResultsPhase, now: Date) {
  return phase.endedAt != null && +now >= timestampMs(phase.endedAt) + LATE_BEACON_GRACE_MS
}

export function cohortExposureQuery(phase: ResultsPhase, now: Date) {
  const from = new Date(timestampMs(phase.startedAt))
  const to = new Date(Math.min(+now, phase.endedAt == null ? Infinity : timestampMs(phase.endedAt)))
  const schedule = phase.schedule
  const inactive = inactiveIntervals({ from: schedule?.startAt, to: schedule?.endAt, tz: schedule?.timeZone ?? 'UTC',
    windows: schedule?.windows ?? [] }, phase.pauses ?? [], { from, to })
  return { experiment: phase.experiment, phase: phase.phase, ...(schedule?.startAt ? { from } : {}), to, inactive }
}

type BuildOptions = {
  budgetMs: number
  now: Date
  options: Pick<ResolvedOptions, 'eventSources' | 'metricSources'>
  readExec: Executor
  source?: CohortSource
}

export async function deriveCohort(exec: Executor, rule: FrozenCohortRule, { now, options, readExec, source }: Omit<BuildOptions, 'budgetMs'>, deadline: number) {
  source ??= await readCohortSource(readExec, rule.experiment, rule.phase)
  if (!source) throw new XpRefusal('cohort-source-invalid', COHORT_COPY.invalid, { reason: 'round' }, 422)
  const { phase, unitType } = source
  const closed = cohortClosed(phase, now)
  const query = cohortExposureQuery(phase, now)
  let members: number
  if (!rule.goal) {
    // The write statement reads committed exposure rows on the transaction and
    // materializes them in SQL without transferring ids to the application.
    members = await replaceExposureCohort(exec, rule.key, now, query, rule.arms)
  } else {
    if (!rule.goal.completed && !closed) throw new XpRefusal('cohort-source-open', COHORT_COPY.open, undefined, 422)
    const definition = phase.metricDefinitions?.find(metric => String(metric.metricId) === rule.goal!.metricId)
    if (!definition) throw new XpRefusal('cohort-source-invalid', COHORT_COPY.invalid, { reason: 'goal' }, 422)
    const exposed = await cohortExposureUnits(readExec, query)
    const units = new Map(exposed.map(unit => [unit.unitId, { arm: unit.arm, firstTs: new Date(unit.firstTs) }]))
    const context = await unitValueContext(readExec, unitType, units)
    const metric = await readUnitMetricEvents(readExec, { phase, unitType, units, context, definition, options, to: query.to, deadline })
    const { values } = metricUnitValues(units, definition, metric, query.to)
    const arms = new Set<string>(rule.arms)
    const desired = [...units.keys()].filter(id => arms.has(units.get(id)!.arm)
      && (rule.goal!.completed ? values.get(id)! > 0 : values.get(id) === 0))
    members = await replaceGoalCohort(exec, rule.key, now, desired)
  }
  await writeCohort(exec, rule, { closed, members, now })
  return { members }
}

export function cohortBuildTimeout(cohortKeys: string[]) {
  return new XpRefusal('cohort-build-timeout', COHORT_COPY.timeout, { cohortKeys }, 409)
}

/** Build and mark the audience ready on the caller's transaction. */
export async function buildCohort(exec: Executor, rule: FrozenCohortRule, opts: BuildOptions): Promise<{ members: number }> {
  const deadline = Date.now() + opts.budgetMs
  try {
    return await withCohortTimeout(exec, deadline, async timed => {
      await lockCohortErasure(timed)
      await lockCohorts(timed, [rule.key])
      const existing = await readCohort(timed, rule.key)
      if (existing?.closed) return { members: existing.members }
      return deriveCohort(timed, rule, opts, deadline)
    })
  } catch (error) {
    if (isCohortTimeout(error)) throw cohortBuildTimeout([rule.key])
    throw error
  }
}

/** Hold every key from the first build through the transition's commit. */
export async function buildStartCohorts(exec: Executor, rules: FrozenCohortRule[], sources: Map<string, CohortSource>, opts: BuildOptions): Promise<void> {
  const keys = sortLockKeys(rules.map(rule => rule.key))
  if (!keys.length) return
  const deadline = Date.now() + opts.budgetMs
  try {
    await withCohortTimeout(exec, deadline, async timed => {
      await lockCohortErasure(timed)
      await lockCohorts(timed, keys)
      for (const key of keys) {
        if (Date.now() >= deadline) throw new ResultsBudgetError()
        const rule = rules.find(rule => rule.key === key)!
        const existing = await readCohort(timed, key)
        if (existing && (existing.closed || rule.goal)) continue
        await deriveCohort(timed, rule, { ...opts, now: new Date(), source: sources.get(key) }, deadline)
      }
    })
  } catch (error) {
    if (isCohortTimeout(error)) throw cohortBuildTimeout(keys)
    throw error
  }
}
