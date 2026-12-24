import type { FrozenCohortRule } from '../cohorts/rule.js'
import type { PayloadRequest } from 'payload'
import type { Arm, DocId, TargetingRule } from '../types/contracts.js'
import type { AllocationChange, ContentChange } from '../db/appends.js'
import type { ExperimentSchedule, PauseInterval } from '../schedule/types.js'
import { XpRefusal } from '../errors.js'

/** Check the round after acquiring the experiment lock and before writing. */
export function requireCurrentRound(expected: number | undefined, current: number | undefined) {
  if (expected !== undefined && expected !== current) {
    throw new XpRefusal('round-changed', 'This test is on a different round. Review the current round and try again.', undefined, 409)
  }
}

export interface PhaseRecord {
  experiment: DocId
  phase: number
  phaseKind: 'test' | 'rollout'
  startedAt: string
  endedAt?: string | null
  seed: string
  arms: Arm[]
  allocation: number
  allocationChanges?: AllocationChange[]
  targeting: Array<TargetingRule | FrozenCohortRule>
  metricDefinitions?: Array<Record<string, unknown>>
  analysis?: Record<string, unknown> & {
    sequentialTuningParameter?: number | null
    beforeSchedule?: { arms?: Arm[]; timeZone?: string | null }
  }
  placementDocs?: import('../db/placements.js').PlacementDoc[] | null
  contentChanges?: ContentChange[]
  pauses: PauseInterval[]
  schedule?: ExperimentSchedule
  scheduleChanges: Array<{ at: string; from: string | null; to: string | null; by: string }>
}

export async function readPhaseRecord(req: PayloadRequest, experimentId: DocId, phase: number): Promise<PhaseRecord & { id: DocId }> {
  // §7.8: frozen configuration lookup serves an authorised transition.
  const { docs } = await req.payload.find({ collection: 'xp-phases', req, overrideAccess: true, depth: 0, limit: 1,
    where: { and: [{ experiment: { equals: experimentId } }, { phase: { equals: phase } }] } })
  if (!docs[0]) throw new XpRefusal('not-found', 'The phase record was not found.', { experimentId, phase }, 404)
  const record = docs[0] as unknown as PhaseRecord & { id: DocId }
  return { ...record, pauses: record.pauses ?? [], schedule: record.schedule ?? undefined, scheduleChanges: record.scheduleChanges ?? [] }
}

/** Caller holds the experiment lock and passes the kernel's transaction req. */
export async function writePhaseRecord(req: PayloadRequest, record: Omit<PhaseRecord, 'pauses' | 'scheduleChanges'> & Partial<Pick<PhaseRecord, 'pauses' | 'scheduleChanges'>> & {
  analysis: Record<string, unknown> & { sequentialTuningParameter: number }
}) {
  // §7.8: transition endpoints' writes to plugin collections.
  return req.payload.create({
    collection: 'xp-phases', data: { ...record, pauses: record.pauses ?? [], scheduleChanges: record.scheduleChanges ?? [] }, req,
    overrideAccess: true,
  })
}

export async function readLatestPhase(req: PayloadRequest, experimentId: DocId) {
  // §7.8: Start and Cancel schedule read phase history inside the authorized transition.
  const { docs } = await req.payload.find({ collection: 'xp-phases', req, overrideAccess: true, depth: 0, limit: 1,
    select: { phase: true, seed: true, startedAt: true, endedAt: true },
    where: { experiment: { equals: experimentId } }, sort: '-phase' })
  return docs[0] as Pick<PhaseRecord, 'phase' | 'seed' | 'startedAt' | 'endedAt'> | undefined
}

export async function latestPhaseNumber(req: PayloadRequest, experimentId: DocId): Promise<number> {
  return Number((await readLatestPhase(req, experimentId))?.phase ?? 0)
}

export async function updatePhaseRecord(req: PayloadRequest, id: DocId, data: Partial<Pick<PhaseRecord, 'pauses' | 'schedule' | 'scheduleChanges' | 'endedAt'>>) {
  // §7.8: the authorized transition writes the phase audit or close under the experiment lock.
  return req.payload.update({ collection: 'xp-phases', req, id, data, overrideAccess: true })
}

/** End only an open phase, preserving the original stop time on a later decide.
 * Caller holds the experiment lock and passes the kernel's transaction req.
 */
export async function setPhaseEndedAt(req: PayloadRequest, experimentId: DocId, phase: number, at: string) {
  // §7.8: phase lookup for transition endpoints' writes to plugin collections.
  const { docs } = await req.payload.find({
    collection: 'xp-phases', req, limit: 1, depth: 0,
    where: { and: [{ experiment: { equals: experimentId } }, { phase: { equals: phase } }] },
    overrideAccess: true,
  })
  const record = docs[0]
  if (!record) throw new XpRefusal('not-found', 'The phase record was not found.', { experimentId, phase }, 404)
  if (record.endedAt) return record
  return updatePhaseRecord(req, record.id, { endedAt: at })
}
