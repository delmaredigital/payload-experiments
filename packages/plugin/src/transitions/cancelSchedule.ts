import type { PayloadRequest } from 'payload'
import { hasPhaseExposures } from '../db/events.js'
import type { DocId } from '../types/contracts.js'
import type { RoundBody, TransitionSuccess } from '../types/endpoints.js'
import { readLatestPhase, readPhaseRecord, requireCurrentRound } from './phaseRecord.js'
import { clearPauseFields, startsInFuture, withScheduledRound } from './scheduledRound.js'
import { refuse, updateExperiment } from './start.js'

export async function cancelSchedule(req: PayloadRequest, id: DocId, { phase: expectedPhase }: RoundBody = {}): Promise<TransitionSuccess> {
  return withScheduledRound(req, id, async (req, exec, current) => {
    requireCurrentRound(expectedPhase, current.phase)
    if (current.status !== 'running' || !startsInFuture(current.startedAt, new Date())) refuse('schedule-started')
    const phase = await readPhaseRecord(req, id, current.phase!)
    if (await hasPhaseExposures(exec, id, phase.phase) || !startsInFuture(current.startedAt, new Date())) refuse('schedule-started')
    // §7.8: Cancel schedule removes its unopened phase in the transition transaction.
    await req.payload.delete({ collection: 'xp-phases', id: phase.id, req, overrideAccess: true })
    const previous = await readLatestPhase(req, id)
    if (!startsInFuture(current.startedAt, new Date())) refuse('schedule-started')
    const beforeSchedule = phase.analysis?.beforeSchedule
    return updateExperiment(req, id, {
      status: previous ? 'stopped' : 'draft',
      phase: previous?.phase ?? 0, seed: previous?.seed ?? null,
      startedAt: previous?.startedAt ?? null, stoppedAt: previous?.endedAt ?? null,
      claimFrom: null, claimTo: null, layerSlices: [], ...clearPauseFields,
      ...(beforeSchedule?.arms ? { arms: beforeSchedule.arms } : {}),
      ...(beforeSchedule?.timeZone !== undefined ? { schedule: { ...current.schedule, timeZone: beforeSchedule.timeZone } } : {}),
    })
  })
}
