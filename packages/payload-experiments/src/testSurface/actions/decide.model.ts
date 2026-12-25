import type { Snapshot } from '../../types/snapshot.js'
import type { DecideBody } from '../../types/endpoints.js'
import { decideGuard } from '../../results/decideGuard.js'
import { wordSnapshotVerdict, type RefreshMode } from '../../results/verdictWording.js'
import { expectedConfirm, matchesConfirm } from '../../transitions/confirmPhrases.js'
import { ACTIONS_COPY as C } from '../copy/actions.js'
import { actionGroupLabel, type ActionGroup } from './actions.model.js'

export function decideState({ snapshot, arms, chosenArm, note, typed, ended = false, refresh }: {
  snapshot: Snapshot | null; arms: readonly ActionGroup[]; chosenArm: string | null; note: string; typed: string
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
  const reason = !chosen || !guarded ? null
    : snapshot && typeof snapshot.verdict.row === 'number' && [1, 2, 3, 4].includes(snapshot.verdict.row)
    // The same sentence the results page shows for this result (stored sentence when a fact is missing).
    ? wordSnapshotVerdict(snapshot, { groups: arms.map(group => ({ arm: group.key, label: group.label, kind: group.kind })),
      controlLabel: arms.find(group => group.kind === 'control')?.label, ended, refresh }).headline
      : !snapshot ? C.noResults
        : snapshot.verdict.recommendedArm === null ? C.noRecommendation
          : chosenArm !== snapshot.verdict.recommendedArm ? C.different : null
  const canSubmit = Boolean(chosen) && (!guarded || (note.trim() !== '' && matchesConfirm(phrase, typed)))
  const body: DecideBody = { winnerArm: chosenArm ?? '', ...(note.trim() ? { note: note.trim() } : {}),
    ...(guarded ? { confirmation: typed.trim() } : {}) }
  return { options, noEvidence: !snapshot || snapshot.exposures.total === 0, prefill: snapshot?.verdict.recommendedArm ?? null, guarded, reason, phrase, canSubmit, body }
}
