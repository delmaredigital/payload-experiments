import { GOAL_ROLES } from './metrics.js'
import type { MetricUnavailableReason } from '../../types/reasons.js'

export const RESULTS_COPY = {
  tests: 'Tests', results: 'Results', test: 'Test',
  asOfDecision: (date: string) => `numbers from ${date}, used for the decision`,
  qualityStates: { ok: 'OK', watch: 'Watch', problem: 'Problem' },
  qualityOK: 'No data quality problems found.', previews: 'Preview links',
  browserBots: "Visitors' browsers report this goal, so bots can affect it. For big decisions, use a goal your server records.",
  methodNotes: {
    sequential: 'Checked with sequential testing, so you can look at results while the test runs.',
    bayesian: "Checked with Bayesian analysis, which gives each version's chance of being better.",
  },
  /** The same notes once the round is over: nothing is still running. */
  methodNotesEnded: {
    sequential: "Checked with sequential testing, so looking at results during the test didn't skew them.",
    bayesian: "Checked with Bayesian analysis, which gives each version's chance of being better.",
  },
  releasePages: 'Release pages',
  releasePagesBody: 'Every address shows its own page again. The result stays recorded.',
  you: 'you',
  group: 'Group', people: 'People', conversions: 'Conversions', average: 'Average', rate: 'Rate',
  lift: 'Change', ci: 'Likely range', adjustedCI: 'Likely range (adjusted)',
  pValue: 'p-value', adjustedPValue: 'Adjusted p-value', chanceToWin: 'Chance to win', risk: 'Risk',
  comparison: 'Comparison', holdout: 'Measured, not compared',
  holdoutBaseline: 'Holdout · baseline', shippedGroup: 'the winner',
  significance: { better: 'Better', worse: 'Worse', none: 'No clear difference' },
  guardrails: { failing: 'Failing', ok: 'OK', warning: 'Watch', insufficient: 'Too little data' },
  plannedEnd: 'Keep running to the planned end date.',
  infeasible: 'A clear answer would take more than 90 days at this traffic.',
  noCap: 'Not capped: fewer than 20 people had this outcome in the 90 days before Start, so every value counts in full.',
  quality: 'Data quality',
  missingWinner: "The stored winner is missing from this round's results.",
  missingWinnerNext: 'Refresh results. If the problem continues, contact a developer before trusting these results.',
  srm: "Traffic isn't splitting as set. Caching, a page placed twice, or automated traffic could affect the split.",
  srmAction: "Don't trust these results. Ask a developer to check for caching, a page placed twice, or automated traffic.",
  multiGroup: 'People who saw more than one group were excluded.',
  multiGroupNext: 'Check for caching or a page placed twice before trusting the results.',
  mismatch: "Beacons that didn't match the assigned group were ignored.",
  mismatchNext: 'Check that the page reports the group it actually showed.',
  rapidBrowserEvents: 'A larger share of visitors acted within seconds of arriving on one version than on another. One version may make it easier to act quickly, or some activity may be automated.',
  rapidBrowserEventsNext: 'Check where the action appears in each version and ask your site team to review the traffic before choosing a winner.',
  identity: 'Some linked identities were seen in different groups.',
  identityNext: 'Check identity linking at sign-in and registration.',
  tooFew: 'Too few people have seen the compared groups.',
  tooFewNext: 'Keep collecting results until each compared group reaches the planned minimum.',
  /** A round that is over collects nothing more, so there is no next step. */
  tooFewEnded: 'Too few people saw the compared groups to give a clear answer.',
  layerFull: 'The layer has fewer slices reserved than the requested allocation.',
  layerNext: 'Free up room in the layer to include more people.',
  unavailable: {
    'source-failed': "couldn't be read this time; the next results run will try again.",
    'source-unavailable': "can't be read because its data source is no longer available. Ask a developer to check this goal.",
    'unit-type-unavailable': "can't be read for the people counted in this test. Ask a developer to check this goal.",
    'non-finite-values': "has values that can't be used. Ask a developer to check this goal's data.",
    'non-finite-covariates': "has earlier values that can't be used. Ask a developer to check this goal's data.",
    budget: "couldn't finish in time; the next results run will try again.",
    'not-supplied': "has no data for this results run; the next results run will try again.",
    'analysis-failed': "couldn't be calculated this time; the next results run will try again.",
  } satisfies Record<MetricUnavailableReason, string>,
  unavailableNext: 'Refresh results. If the problem continues, contact a developer.',
  loading: 'Loading results…',
  refreshing: 'Refreshing…', retryPreview: 'Retry preview links',
  forbidden: "You don't have access to results.",
  empty: 'No results yet — the first results appear within the hour after Start.',
  /** A scheduled test; the page header already says when it starts. */
  notStarted: 'Results appear after the test starts.',
  retry: 'Retry', round: 'Round', recompute: 'Refresh results', recomputing: 'Refreshing…', updated: (time: string) => `Updated ${time}`, previousRound: 'Choose the latest test round to decide.',
  primary: GOAL_ROLES.primary, secondary: `${GOAL_ROLES.secondary} (not used for the decision)`, guardrail: GOAL_ROLES.guardrail,
  chart: 'Likely range over time', noHistory: 'Not enough history yet.',
} as const

const VERDICT_DIRECTION = (percent: string, higher: boolean) => `${percent} ${higher ? 'higher' : 'lower'}`

/** Verdict wording shown on the results page and stored with new results.
 * Numbers arrive already formatted; these sentences never round or re-sign them. */
export const VERDICT_COPY = {
  unavailable: (goal: string) => `Results can't be shown: ${goal} couldn't be read.`,
  unavailableAction: 'Refresh results. If this keeps happening, contact a developer.',
  /** The same step for people who have no Refresh results button where they read it. */
  unavailableActionElsewhere: {
    'results-page': "Refresh results on the test's results page. If this keeps happening, contact a developer.",
    ask: 'Ask whoever manages this test to refresh the results. If this keeps happening, contact a developer.',
    developer: 'Ask a developer to check this goal.',
  },
  dataProblem: "Data problem: visitors aren't being split the way you set.",
  harm: (version: string, goal: string) => `Stop: ${version} is making ${goal} worse.`,
  collecting: 'Collecting data.',
  stoppedEarly: 'Stopped before enough data was collected.',
  originalBetter: (control: string) => `${control} is better.`,
  decideFor: (control: string) => `Decide for ${control}.`,
  everyOtherWorse: 'Every other version did worse.',
  worseNoneBetter: (versions: string, count: number, control: string) =>
    `${versions} ${count === 1 ? 'is' : 'are'} worse than ${control}, and no version did better.`,
  decideOrRestart: (control: string, count: number) =>
    `Decide for ${control}, or start a new round without ${count === 1 ? 'it' : 'them'}.`,
  severalWinners: (count: number, control: string, best: string) =>
    `${count === 2 ? 'Both versions' : `All ${count} versions`} beat ${control}. ${best} improved ${count === 2 ? 'more' : 'the most'}, but they weren't compared with each other.`,
  likelyWinner: (version: string, chance: string) => `${version} is winning: ${chance} chance of being better.`,
  moreThan: (percent: string) => `more than ${percent}`,
  winning: (version: string, change: string, range: string) => `${version} is winning: ${change} (likely between ${range}).`,
  change: (goal: string, percent: string, higher: boolean) => `${goal} ${VERDICT_DIRECTION(percent, higher)}`,
  direction: (percent: string, higher: boolean) => VERDICT_DIRECTION(percent, higher),
  range: (low: string, high: string) => `${low} and ${high}`,
  mixed: (better: string, worse: string) => `Mixed results: ${better} did better, ${worse} did worse.`,
  mixedAction: 'Look at each version before deciding.',
  noDifference: 'No clear difference found with this much data.',
  sinceShipping: (winner: string, change: string, control: string, range: string) =>
    `Since shipping ${winner}: ${change} than for people still seeing ${control} (likely between ${range}).`,
  sinceShippingUnclear: (winner: string, goal: string, change: string, control: string, range: string) =>
    `Since shipping ${winner}: no clear change in ${goal} yet compared with people still seeing ${control} (${change} so far, likely between ${range}).`,
} as const

export const pagesReleasedCopy = (date: string, name?: string) => `Pages released ${date}${name ? ` by ${name}` : ''}`

export const roundLabel = (round: number, kind: string) => `Round ${round} · ${kind}`
export const decidedTitle = (winner: string) => `Decided: ${winner}`
export const shippingTitle = (winner: string) => `Since shipping ${winner}`
export const keepRunningTo = (date: string) => `Keep running to the planned end (${date}).`
export const pastPlannedEnd = (date: string) => `The planned end was ${date}.`
export const moreDays = (days: string) => `At this traffic, a clear answer needs about ${days} more ${days === '1' ? 'day' : 'days'}.`
export const moreWeekends = (weekends: string) => `At this traffic, a clear answer needs about ${weekends} more ${weekends === '1' ? 'weekend' : 'weekends'}.`
export const collectingCopy = (n: string, minimum: string, conversions: string, conversionMinimum: string) =>
  `${n} of ${minimum} people, ${conversions} of ${conversionMinimum} conversions`
export const uncappedTotal = (total: string) => `Total ${total} (not capped)`
export const cappedCount = (count: string, cap: string) => `${count} capped at ${cap}`
export const revenueCapHelp = (threshold: string) =>
  `Amounts above ${threshold} are limited in the comparison. Totals include the full amounts.`
export const percentileCapHelp = (tail: number) => revenueCapHelp(tail === 0
  ? 'the largest amount from the 90 days before the test'
  : `the cutoff for the largest ${tail}% of amounts from the 90 days before the test`)
export const atLeast = (bound: string) => `at least ${bound}`
export const atMost = (bound: string) => `at most ${bound}`
export const intervalCopy = (low: string, high: string) => `${low} to ${high}`
export const srmP = (p: string) => `Traffic split check: p = ${p}.`
export const shareCopy = (label: string, expected: string, observed: string) => `${label}: expected ${expected}, observed ${observed}`
export const exclusionCopy = (count: string, share: string) => `${count} excluded (${share}).`
export const ignoredCopy = (count: string) => `${count} ignored.`
export const conflictCopy = (share: string) => `${share} with identity conflicts.`
export const metricUnavailable = (name: string, reason: string) => `${name} ${RESULTS_COPY.unavailable[Object.hasOwn(RESULTS_COPY.unavailable, reason) ? reason as MetricUnavailableReason : 'source-failed']}`
export const chartSummary = (metric: string, groups: string, from: string, to: string, changes: string[] = []) =>
  `${metric}: change and likely range for ${groups}, ${from} to ${to}.${changes.length ? ` Content changed on ${new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' }).format(changes)}.` : ''}`
export const contentChangeTitle = (date: string) => `Content changed ${date} by an editor`


/** Use the frozen control label in the fixed wording stored by older verdict writers. */
export function verdictControlCopy(sentence: string, control: string): string {
  return sentence
    .replace(/^The Original is better\.(?= Decide for the Original\.$|$)/, () => `${control} is better.`)
    .replace(/(^|\. )Decide for the Original(?=\.$| or restart without (?:it|them)\.$)/, (_, boundary) => `${boundary}Decide for ${control}`)
    .replace(/^((?:Both|All \d+ variants) beat )the Original;/, (_, lead) => `${lead}${control};`)
    .replace(/^(The main outcome improved compared with |This describes the shipped version compared with people still seeing )the Original\.$/, (_, lead) => `${lead}${control}.`)
    // Both the running ("so far") and the stopped form of the stored counts name the control.
    .replace(/(^|\. )((?:Smallest group|Fewest conversions)(?: so far)?: )Original,/g, (_, boundary, lead) => `${boundary}${lead}${control},`)
}
