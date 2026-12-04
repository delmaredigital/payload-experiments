import type { PayloadRequest } from 'payload'
import type { DocId, ResolvedOptions } from '../types/contracts.js'
import { deriveCohort, cohortBuildTimeout } from '../cohorts/build.js'
import { inCohortTransaction } from '../db/cohortTransactions.js'
import { checkCohorts } from '../cohorts/readiness.js'
import { cohortReadRequest, freezeCohortTargeting, loadCohortFacts } from '../cohorts/readinessData.js'
import { isCohortRule } from '../cohorts/rule.js'
import { isCohortTimeout, readCohort, withCohortTimeout } from '../db/cohorts.js'
import { lockCohortErasure, lockCohorts, lockTransitionScope, sortLockKeys } from '../db/locks.js'
import { raceDeadline } from '../db/executor.js'
import { resultsExecutor } from '../db/snapshots.js'
import { readStartInputExperiment } from './preflightData.js'
import { refuse } from './start.js'
import { XpRefusal } from '../errors.js'

const BUILD_NOW_BUDGET_MS = 55_000

export async function buildCohortsNow<TUser extends { id: DocId }>(req: PayloadRequest, experimentId: DocId, options: ResolvedOptions<TUser>) {
  const now = new Date()
  const deadline = +now + BUILD_NOW_BUDGET_MS
  const readExec = resultsExecutor(req.payload, () => deadline - Date.now())
  let keys: string[] = []
  const cohorts: Array<{ key: string; members: number }> = []
  try {
    const experiment = await raceDeadline(deadline, () => readStartInputExperiment(cohortReadRequest(req), experimentId))
    if (!experiment) throw new XpRefusal('not-found', 'Experiment not found', undefined, 404)
    if (experiment.status !== 'draft' && experiment.status !== 'stopped') refuse('invalid-status')
    if (!experiment.targeting?.some(isCohortRule)) return { cohorts }
    const facts = await loadCohortFacts(req, readExec, experiment, options, false, now, deadline)
    const checks = checkCohorts(experiment, facts)
    if (checks.length) refuse(checks[0]!.code, { ...checks[0]!.detail, checks })
    const { rules, sources } = freezeCohortTargeting(experiment, facts)
    keys = sortLockKeys(rules.map(rule => rule.key))
    for (const key of keys) {
      const rule = rules.find(rule => rule.key === key)!
      const result = await inCohortTransaction(req.payload, deadline, exec => withCohortTimeout(exec, deadline, async timed => {
        await lockTransitionScope(timed, { experimentId })
        const current = await raceDeadline(deadline, () => readStartInputExperiment(cohortReadRequest(req), experimentId))
        if (current?.status !== 'draft' && current?.status !== 'stopped') refuse('invalid-status')
        if (experiment.updatedAt !== current.updatedAt) refuse('stale-draft')
        await lockCohortErasure(timed)
        await lockCohorts(timed, [key])
        const ready = await readCohort(timed, key)
        return ready ?? deriveCohort(timed, rule, { now, options, readExec, source: sources.get(key) }, deadline)
      }))
      cohorts.push({ key, members: result.members })
    }
  } catch (error) {
    if (isCohortTimeout(error) || error instanceof XpRefusal && error.code === 'cohort-build-timeout') throw cohortBuildTimeout(keys)
    throw error
  }
  return { cohorts }
}
