import type { ArmKey } from '../../types/contracts.js'
import type { CohortRule } from '../../cohorts/rule.js'
import { GROUP_LABELS } from './arms.js'

export const COHORT_COPY = {
  invalid: 'Check the earlier test, round, versions and goal for this audience.',
  cycle: 'An earlier test in this audience also depends on this test.',
  open: "To use people who didn't complete a goal, wait until 24 hours after the earlier round ends.",
  lookup: 'Ask your developer to connect earlier-test audiences to the experiments proxy.',
  noExposures: "No one has seen this test in its first hour. If your site's proxy doesn't look up audiences from earlier tests, every visitor sees the Original: check that `lookupCohorts` is set in the proxy runtime.",
  timeout: 'This audience needs more time. Build the audience, then start the test.',
  source: 'Choose an earlier test.',
  self: 'Choose a different test.',
  arms: 'Choose at least one version.',
  goal: 'Choose whether people completed the goal.',
  round: 'Enter a positive whole round number.',
  unavailable: 'Audience from an earlier test',
} as const

const versionList = new Intl.ListFormat('en-US', { type: 'disjunction' })

export function cohortRuleSummary(rule: CohortRule, names: {
  experiment?: string; arms?: Partial<Record<ArmKey, string>>; goal?: string
} = {}): string {
  const audience = rule.include ? 'People who saw' : 'Excluding people who saw'
  const versions = rule.arms.map(arm => names.arms?.[arm] ?? (arm === 'control' ? 'the Original' : GROUP_LABELS[arm]))
  const round = rule.phase === 'latest' ? 'latest round' : `round ${rule.phase}`
  const goal = rule.goal ? ` and ${rule.goal.completed ? 'completed' : "didn't complete"} ${names.goal ?? 'the selected goal'}` : ''
  return `${audience} ${versionList.format(versions)} in ${names.experiment ?? 'an earlier test'} (${round})${goal}`
}
