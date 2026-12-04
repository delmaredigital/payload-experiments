import type { Payload } from 'payload'
import { inCohortTransaction } from '../db/cohortTransactions.js'
import { cohortIsReferenced, isCohortTimeout, readCohort, readCohortSource, refreshableCohortKeys,
  sweepableCohortKeys, sweepCohortKey, withCohortTimeout } from '../db/cohorts.js'
import { lockCohortErasure, lockCohorts } from '../db/locks.js'
import { LATE_BEACON_GRACE_MS, resultsExecutor } from '../db/snapshots.js'
import { safeError } from '../log.js'
import { XpRefusal } from '../errors.js'
import type { ResolvedOptions } from '../types/contracts.js'
import { deriveCohort } from './build.js'
import { DAY_MS } from '../schedule/roundTime.js'

export async function refreshCohorts(payload: Payload, { budgetMs, now = new Date() }: { budgetMs: number; now?: Date }) {
  const deadline = Date.now() + budgetMs
  const options = payload.config.custom?.xp as ResolvedOptions
  if (budgetMs <= 0) return
  const readExec = resultsExecutor(payload, () => deadline - Date.now())
  try {
    for (const key of await refreshableCohortKeys(readExec)) {
      if (Date.now() >= deadline) break
      try {
        await inCohortTransaction(payload, deadline, exec => withCohortTimeout(exec, deadline, async timed => {
          await lockCohortErasure(timed)
          await lockCohorts(timed, [key])
          const current = await readCohort(timed, key)
          if (!current || current.closed || +new Date(current.builtAt) >= +now || !await cohortIsReferenced(timed, key)) return
          const source = await readCohortSource(timed, current.rule.experiment, current.rule.phase)
          if (!source || source.phase.endedAt != null && +new Date(source.phase.endedAt) < +now - (options.events?.retentionDays ?? 180) * DAY_MS) return
          await deriveCohort(timed, { ...current.rule, include: true }, { now, options, readExec, source }, deadline)
        }))
      } catch (error) {
        if (isCohortTimeout(error) || error instanceof XpRefusal && error.code === 'cohort-build-timeout') break
        payload.logger.warn({ err: safeError(error), cohortKey: key }, 'Experiment audience refresh failed')
      }
    }
  } catch (error) {
    if (!isCohortTimeout(error)) payload.logger.warn({ err: safeError(error) }, 'Experiment audience refresh could not be scheduled')
  }
}

export async function sweepCohorts(payload: Payload, { now, retentionDays, deadline }: { now: Date; retentionDays: number; deadline: number }) {
  const readExec = resultsExecutor(payload, () => deadline - Date.now())
  const stale = new Date(+now - LATE_BEACON_GRACE_MS)
  const cutoff = new Date(+now - retentionDays * DAY_MS)
  try {
    for (const key of await sweepableCohortKeys(readExec, stale, cutoff)) {
      if (Date.now() >= deadline) return
      await inCohortTransaction(payload, deadline, exec => withCohortTimeout(exec, deadline, async timed => {
        await lockCohortErasure(timed)
        await lockCohorts(timed, [key])
        await sweepCohortKey(timed, key, stale, cutoff)
      }))
    }
  } catch (error) {
    if (!isCohortTimeout(error)) payload.logger.warn({ err: safeError(error) }, 'Experiment audience retention sweep failed')
  }
}
