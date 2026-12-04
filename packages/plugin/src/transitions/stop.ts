import type { PayloadRequest } from 'payload'
import type { DocId } from '../types/contracts.js'
import type { RoundBody } from '../types/endpoints.js'
import { readPhaseRecord, requireCurrentRound, setPhaseEndedAt } from './phaseRecord.js'
import { requireStarted, withScheduledRound } from './scheduledRound.js'
import { refuse, updateExperiment, type TransitionExperiment } from './start.js'

export async function stopRound(req: PayloadRequest, current: TransitionExperiment, at: string, system = false) {
  await setPhaseEndedAt(req, current.id, current.phase!, at)
  return updateExperiment(req, current.id, { status: 'stopped', layerSlices: [], stoppedAt: at }, system)
}

export async function stop(req: PayloadRequest, { experimentId, phase: expectedPhase }: RoundBody & { experimentId: DocId }) {
  return withScheduledRound(req, experimentId, async (req, _exec, current) => {
    requireCurrentRound(expectedPhase, current.phase)
    if (current.status !== 'running' && current.status !== 'paused') refuse('invalid-status')
    const now = new Date()
    requireStarted(current.startedAt, now)
    const scheduledEnd = current.claimTo ? new Date(current.claimTo) : null
    const at = current.status === 'paused' ? current.pausedAt
      : scheduledEnd && scheduledEnd <= now ? scheduledEnd.toISOString() : now.toISOString()
    if (!at) refuse('invalid-phase')
    return stopRound(req, current, at)
  })
}

class ScheduleNoLongerDue extends Error {}

/** System-only Stop. Re-read the frozen end inside the lock so a concurrent
 * reschedule, pause, decision or new round wins over discovery by runResults. */
export async function stopScheduledExperiment(req: PayloadRequest, { experimentId, phase, dueBy, deadline }: {
  experimentId: DocId; phase: number; dueBy: Date; deadline: number
}): Promise<void> {
  try {
    await withScheduledRound(req, experimentId, async (req, _exec, current) => {
      if (current.status !== 'running' || current.phase !== phase) throw new ScheduleNoLongerDue()
      const record = await readPhaseRecord(req, experimentId, phase)
      const endAt = record.schedule?.endAt
      if (record.phaseKind !== 'test' || !endAt || new Date(endAt) > dueBy) throw new ScheduleNoLongerDue()
      return stopRound(req, current, new Date(endAt).toISOString(), true)
    }, deadline)
  } catch (error) {
    if (!(error instanceof ScheduleNoLongerDue)) throw error
  }
}
