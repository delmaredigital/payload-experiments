import type { PayloadRequest } from 'payload'
import { lockPagePaths } from '../db/locks.js'
import { raceDeadline, type Executor } from '../db/executor.js'
import type { Claim } from '../schedule/ranges.js'
import type { DocId } from '../types/contracts.js'
import { assertNoOverlap } from './assertNoOverlap.js'
import { pageTargetPaths, relationshipId } from './checkStart.js'
import { withTransition } from './kernel.js'
import { readExperiment, refuse, type TransitionExperiment } from './start.js'

/** Status and claim checks use the document read after acquiring the transition locks. */
export async function withScheduledRound<T>(req: PayloadRequest, id: DocId,
  apply: (req: PayloadRequest, exec: Executor, current: TransitionExperiment) => Promise<T>, deadline?: number) {
  const before = await (deadline === undefined ? readExperiment(req, id) : raceDeadline(deadline, () => readExperiment(req, id)))
  const flagPointId = before.kind === 'flag' ? before.flagPoint : undefined
  const { result: doc, revision } = await withTransition(req, {
    experimentId: id, layerId: relationshipId(before.layer), flagPointId,
    ...(deadline === undefined ? {} : { deadline, requireOwnedTransaction: true }),
  }, async ({ req, exec }) => {
    const current = await readExperiment(req, id)
    if (current.kind === 'flag' && current.flagPoint !== flagPointId) refuse('stale-edit')
    return apply(req, exec, current)
  })
  return { doc, revision: revision! }
}

export function startsInFuture(startedAt: string | null | undefined, now: Date): boolean {
  return startedAt != null && new Date(startedAt) > now
}

export function requireStarted(startedAt: string | null | undefined, now: Date): void {
  if (startsInFuture(startedAt, now)) refuse('not-live')
}

export async function checkRoundClaim(exec: Executor, current: TransitionExperiment, claim: Claim): Promise<void> {
  if (current.kind === 'page') await lockPagePaths(exec, pageTargetPaths(current.arms))
  await assertNoOverlap(exec, current, claim)
}

export const clearPauseFields = { pausedAt: null, pausedBy: null, pauseReason: null } as const
