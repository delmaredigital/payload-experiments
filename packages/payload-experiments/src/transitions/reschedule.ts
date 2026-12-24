import type { PayloadRequest } from 'payload'
import { storedClaim } from '../db/occupancy.js'
import type { DocId, ResolvedOptions } from '../types/contracts.js'
import type { RescheduleBody, TransitionSuccess } from '../types/endpoints.js'
import { readPhaseRecord, requireCurrentRound, updatePhaseRecord } from './phaseRecord.js'
import { checkRoundClaim, withScheduledRound } from './scheduledRound.js'
import { refuse, updateExperiment } from './start.js'

export async function rescheduleExperiment(req: PayloadRequest, id: DocId, { endAt, phase: expectedPhase }: RescheduleBody): Promise<TransitionSuccess> {
  const end = endAt === null ? null : new Date(endAt)
  if (end !== null && (typeof endAt !== 'string' || !Number.isFinite(+end))) refuse('invalid-body', { field: 'schedule.endAt' })
  return withScheduledRound(req, id, async (req, exec, current) => {
    requireCurrentRound(expectedPhase, current.phase)
    if (current.status !== 'running' && current.status !== 'paused') refuse('invalid-status')
    const phase = await readPhaseRecord(req, id, current.phase!)
    if (end !== null && (end <= new Date() || end <= new Date(phase.startedAt))) refuse('reschedule-past', { field: 'schedule.endAt' })
    await checkRoundClaim(exec, current, { ...storedClaim(current), to: end })
    const now = new Date()
    if (end !== null && end <= now) refuse('reschedule-past', { field: 'schedule.endAt' })
    const to = end?.toISOString() ?? null
    const options = req.payload.config.custom?.xp as ResolvedOptions
    // An end-only schedule has no wall-clock windows. UTC supplies the zone if none was configured.
    const timeZone = phase.schedule?.timeZone || current.schedule?.timeZone || options.timeZone || 'UTC'
    const schedule = { ...phase.schedule, windows: phase.schedule?.windows ?? [], timeZone }
    if (to === null) delete schedule.endAt
    else schedule.endAt = to
    const entry = { at: now.toISOString(), from: phase.schedule?.endAt ?? null, to, by: String(req.user!.id) }
    await updatePhaseRecord(req, phase.id, { schedule, scheduleChanges: [...phase.scheduleChanges, entry] })
    return updateExperiment(req, id, { schedule: { ...current.schedule, timeZone, endAt: to }, claimTo: to })
  })
}
