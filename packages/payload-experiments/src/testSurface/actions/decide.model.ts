import type { Snapshot } from '../../types/snapshot.js'
import type { DecideBody, PhaseSummary } from '../../types/endpoints.js'
import { decideGuard } from '../../results/decideGuard.js'
import { wordSnapshotVerdict, type RefreshMode } from '../../results/verdictWording.js'
import { expectedConfirm, matchesConfirm } from '../../transitions/confirmPhrases.js'
import { ACTIONS_COPY as C } from '../copy/actions.js'
import { actionGroupLabel, type ActionGroup } from './actions.model.js'

/**
 * A plain caution when the results have no clear winner (collecting data, or no clear winner yet). Names the
 * version ahead on the main goal only from the stored changes and the goal's direction; with either missing,
 * or no version ahead, it says the choice is a judgment call.
 */
export function noClearWinnerCaution(snapshot: Snapshot | null, arms: readonly ActionGroup[], metrics?: PhaseSummary['metrics']): string | null {
  if (!snapshot || snapshot.exposures.total === 0 || (snapshot.verdict.row !== 4 && snapshot.verdict.row !== 9)) return null
  const primary = snapshot.metrics.find(metric => metric.role === 'primary')
  const goal = primary && metrics?.find(metric => String(metric.metricId) === String(primary.metricId))
  if (!primary || !goal || primary.unavailable !== undefined) return C.noClearWinner
  const sign = goal.direction === 'decrease' ? -1 : 1
  const groups = arms.filter(group => group.key !== 'holdout' && group.kind !== 'holdout')
  const control = groups.find(group => group.kind === 'control' || group.key === 'control')
  const changes = groups.filter(group => group !== control).map(group => ({ group, change: primary.comparisons.find(item => item.arm === group.key)?.lift }))
  if (!control || !changes.length || changes.some(({ change }) => typeof change !== 'number' || !Number.isFinite(change))) return C.noClearWinner
  const best = changes.reduce((a, b) => sign * b.change! > sign * a.change! ? b : a)
  const leader = sign * best.change! > 0 ? best.group : changes.every(({ change }) => sign * change! < 0) ? control : null
  return leader ? C.noClearWinnerAhead(actionGroupLabel(leader.key, leader.label)) : C.noClearWinner
}

export function decideState({ snapshot, arms, chosenArm, note, typed, ended = false, refresh, metrics }: {
  snapshot: Snapshot | null; arms: readonly ActionGroup[]; chosenArm: string | null; note: string; typed: string
  /** The round's goals, for the main goal's direction in the no-clear-winner caution. */
  metrics?: PhaseSummary['metrics']
  /** The round is over, so a "collecting" result reads as stopped early, as on the results page. */
  ended?: boolean
  /** Whether a Refresh results button is on the screen behind the dialog (see RefreshMode). */
  refresh?: RefreshMode
}) {
  const options = arms.filter(group => group.key !== 'holdout' && group.kind !== 'holdout')
    .map(group => ({ value: group.key, label: actionGroupLabel(group.key, group.label) }))
  const chosen = options.find(option => option.value === chosenArm)
  const guarded = decideGuard(snapshot, chosenArm ?? '')
  const phrase = expectedConfirm('decide', chosen?.label ?? '')
  const caution = noClearWinnerCaution(snapshot, arms, metrics)
  const guardReason = !chosen || !guarded ? null
    : snapshot && typeof snapshot.verdict.row === 'number' && [1, 2, 3, 4].includes(snapshot.verdict.row)
    // The same sentence the results page shows for this result (stored sentence when a fact is missing).
    ? wordSnapshotVerdict(snapshot, { groups: arms.map(group => ({ arm: group.key, label: group.label, kind: group.kind })),
      controlLabel: arms.find(group => group.kind === 'control')?.label, ended, refresh }).headline
      : !snapshot ? C.noResults
        : snapshot.verdict.recommendedArm === null ? C.noRecommendation
          : chosenArm !== snapshot.verdict.recommendedArm ? C.different : null
  // "No recommendation yet" says what the caution already says; the results page's own sentence (row 4) stays.
  const reason = caution && guardReason === C.noRecommendation ? null : guardReason
  const canSubmit = Boolean(chosen) && (!guarded || (note.trim() !== '' && matchesConfirm(phrase, typed)))
  const body: DecideBody = { winnerArm: chosenArm ?? '', ...(note.trim() ? { note: note.trim() } : {}),
    ...(guarded ? { confirmation: typed.trim() } : {}) }
  return { options, noEvidence: !snapshot || snapshot.exposures.total === 0, prefill: snapshot?.verdict.recommendedArm ?? null, guarded, reason, caution, phrase, canSubmit, body }
}
