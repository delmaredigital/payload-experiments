import type { PhaseSummary } from '../../../types/endpoints.js'
import type { Status } from '../../../types/contracts.js'
import { armLabel } from '../../labels.js'
import { formatCount } from '../../results/format.js'
import { collectingRecommendation, noDifferenceRecommendation } from '../../copy/recommendation.js'
import { RESULTS_COPY } from '../../copy/results.js'
import { hasMissingRolloutWinner, type DisplaySnapshot } from '../../results/snapshot.js'
import { refreshStep } from '../../results/results.model.js'
import type { RefreshMode } from '../../../results/verdictWording.js'

/** Add guidance only when it gives the editor information the verdict does not. */
export function recommendation({ snapshot, phase, status, isDecidedTestRound, refresh }: {
  /** Whether this screen has a Refresh results button (see RefreshMode). */
  refresh?: RefreshMode
  snapshot: DisplaySnapshot
  phase: PhaseSummary
  status: Status
  isDecidedTestRound: boolean
}): string | null {
  if (hasMissingRolloutWinner(snapshot)) return `${RESULTS_COPY.missingWinner} ${refreshStep(refresh, RESULTS_COPY.missingWinnerNext)}`
  if (isDecidedTestRound) return null
  if (snapshot.verdict.code === 'collecting' && status === 'running' && snapshot.power.exposuresNeededPerArm != null) {
    const groups = phase.arms.filter(arm => arm.kind !== 'holdout').length
    return collectingRecommendation(formatCount(Math.round(snapshot.power.exposuresNeededPerArm * groups)))
  }
  if (snapshot.verdict.code === 'no-difference') {
    const control = phase.arms.find(arm => arm.kind === 'control')
    return noDifferenceRecommendation(control?.label.trim() || armLabel('control'))
  }
  return null
}
