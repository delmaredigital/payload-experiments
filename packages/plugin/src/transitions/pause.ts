import type { PayloadRequest } from 'payload'
import type { DocId } from '../types/contracts.js'
import type { PauseBody, TransitionSuccess } from '../types/endpoints.js'
import { readPhaseRecord, requireCurrentRound, updatePhaseRecord } from './phaseRecord.js'
import { requireStarted, withScheduledRound } from './scheduledRound.js'
import { refuse, updateExperiment } from './start.js'

export async function pauseExperiment(req: PayloadRequest, id: DocId, { reason, phase: expectedPhase }: PauseBody): Promise<TransitionSuccess> {
  if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) refuse('invalid-body')
  return withScheduledRound(req, id, async (req, _exec, current) => {
    requireCurrentRound(expectedPhase, current.phase)
    const now = new Date()
    if (current.status !== 'running' && current.status !== 'decided') refuse('not-live')
    requireStarted(current.startedAt, now)
    const phase = await readPhaseRecord(req, id, current.phase!)
    if (phase.phaseKind === 'rollout') refuse('not-pausable')
    if (current.status !== 'running') refuse('not-live')
    const from = now.toISOString()
    const by = String(req.user!.id)
    await updatePhaseRecord(req, phase.id, { pauses: [...phase.pauses, { from, by, ...(reason !== undefined ? { reason } : {}) }] })
    return updateExperiment(req, id, { status: 'paused', pausedAt: from, pausedBy: by, pauseReason: reason ?? null })
  })
}
