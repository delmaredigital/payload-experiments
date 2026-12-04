import type { PayloadRequest } from 'payload'
import { storedClaim } from '../db/occupancy.js'
import type { DocId } from '../types/contracts.js'
import type { RoundBody, TransitionSuccess } from '../types/endpoints.js'
import { readPhaseRecord, requireCurrentRound, updatePhaseRecord } from './phaseRecord.js'
import { checkRoundClaim, clearPauseFields, withScheduledRound } from './scheduledRound.js'
import { stopRound } from './stop.js'
import { refuse, updateExperiment } from './start.js'

export async function resumeExperiment(req: PayloadRequest, id: DocId, { phase: expectedPhase }: RoundBody = {}): Promise<TransitionSuccess> {
  return withScheduledRound(req, id, async (req, exec, current) => {
    requireCurrentRound(expectedPhase, current.phase)
    if (current.status !== 'paused') refuse('invalid-status')
    const phase = await readPhaseRecord(req, id, current.phase!)
    const endAt = phase.schedule?.endAt ? new Date(phase.schedule.endAt) : null
    if (endAt && endAt <= new Date()) return stopRound(req, current, endAt.toISOString())
    await checkRoundClaim(exec, current, storedClaim(current))
    const now = new Date()
    if (endAt && endAt <= now) return stopRound(req, current, endAt.toISOString())
    const open = phase.pauses.at(-1)
    if (!open || open.to !== undefined) refuse('invalid-phase')
    await updatePhaseRecord(req, phase.id, { pauses: [...phase.pauses.slice(0, -1), { ...open, to: now.toISOString() }] })
    return updateExperiment(req, id, { status: 'running', ...clearPauseFields })
  })
}
