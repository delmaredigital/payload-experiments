import type { PayloadRequest } from 'payload'
import { hasPhaseExposures } from '../db/events.js'
import type { DocId } from '../types/contracts.js'
import type { RoundBody, TransitionSuccess } from '../types/endpoints.js'
import { readPhaseRecord, requireCurrentRound } from './phaseRecord.js'
import { startsInFuture, withScheduledRound } from './scheduledRound.js'
import { refuse, updateExperiment } from './start.js'

export async function cancelSchedule(req: PayloadRequest, id: DocId, { phase: expectedPhase }: RoundBody = {}): Promise<TransitionSuccess> {
  return withScheduledRound(req, id, async (req, exec, current) => {
    requireCurrentRound(expectedPhase, current.phase)
    if (current.status !== 'running' || !startsInFuture(current.startedAt, new Date())) refuse('schedule-started')
    const phase = await readPhaseRecord(req, id, current.phase!)
    if (await hasPhaseExposures(exec, id, phase.phase) || !startsInFuture(current.startedAt, new Date())) refuse('schedule-started')
    // §7.8: Cancel schedule removes its unopened phase in the transition transaction.
    await req.payload.delete({ collection: 'xp-phases', id: phase.id, req, overrideAccess: true })
    return updateExperiment(req, id, {
      status: 'draft', phase: 0, seed: null, startedAt: null, claimFrom: null, claimTo: null, layerSlices: [],
    })
  })
}
