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

const audienceCount = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 })
const exitCount = new Intl.NumberFormat('en-US')

export const COHORT_EDITOR = {
  add: 'Add people from an earlier test',
  test: 'Test',
  search: 'Search earlier tests',
  invalidSearch: 'Enter a valid search or test ID.',
  noAttributes: 'No visitor attributes are available for rules.',
  loading: 'Loading tests…',
  empty: 'No earlier tests are available.',
  noMatches: 'No earlier tests match your search.',
  searchError: "Couldn't load earlier tests.",
  round: 'Round',
  chooseTestFirst: 'Choose a test first',
  draftLabel: 'Earlier-test audience',
  versions: 'Versions',
  outcome: 'Outcome',
  any: 'Any outcome',
  completed: 'Completed it',
  notCompleted: "Didn't complete it",
  participation: 'Include or exclude',
  include: 'Only these people',
  exclude: 'Everyone except these people',
  noEstimate: 'Size shows after the first results run.',
  tooSmall: 'This audience may be too small to reach a reliable answer.',
  build: 'Build the audience',
  progress: 'Building the audience… this can take up to a minute',
  whoTookPart: 'Who took part',
  singularExit: '1 person left this audience after they first saw the test. They stay in the results, and saw the Original afterwards.',
} as const

export const cohortRoundCount = (count: number) => count === 1 ? '1 round' : `${count} rounds`
export const latestCohortRound = (round: number | null) => round == null ? 'Latest round' : `Latest round (round ${round})`
/** Dates read in the site's time zone (the schedule default), else the browser's. */
export function cohortRoundLabel({ phase, startedAt, endedAt }: { phase: number; startedAt: string; endedAt: string | null }, timeZone?: string) {
  const roundDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(timeZone ? { timeZone } : {}) })
  const from = roundDate.format(new Date(startedAt))
  return `Round ${phase} · ${from}${endedAt ? `–${roundDate.format(new Date(endedAt))}` : ''}`
}
export const cohortGrowth = (name: string) => `This group grows while ${name} runs.`
export const cohortSizeLabel = (size: number, include: boolean) =>
  include ? `About ${audienceCount.format(size)} people` : `Leaves out about ${audienceCount.format(size)} people`
export const cohortReviewLabel = (size: number) => `Only about ${audienceCount.format(size)} people can take part.`
export const cohortExitsLabel = (size: number) => size === 1 ? COHORT_EDITOR.singularExit
  : `${exitCount.format(size)} people left this audience after they first saw the test. They stay in the results, and saw the Original afterwards.`

export const COHORT_REFUSALS = {
  'cohort-source-invalid': COHORT_COPY.invalid,
  'cohort-cycle': COHORT_COPY.cycle,
  'cohort-source-open': COHORT_COPY.open,
  'cohort-lookup-missing': COHORT_COPY.lookup,
  'cohort-build-timeout': COHORT_COPY.timeout,
} as const
