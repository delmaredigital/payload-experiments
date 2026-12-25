import type { Snapshot } from '../types/snapshot.js'
import { VERDICT_COPY as W, verdictControlCopy } from '../testSurface/copy/results.js'

type Verdict = Snapshot['verdict']
type GroupKind = 'control' | 'variant' | 'holdout'

/** Stored facts the wording may read. Every field is optional on purpose: an older
 * stored result can lack any of them, and a missing fact means "keep the old sentence". */
export interface VerdictWordingFacts {
  phaseKind?: 'test' | 'rollout'
  method?: 'sequential' | 'bayesian'
  /** The main goal's name. */
  goal?: string
  /** The frozen name of the test's Original. */
  controlLabel?: string
  groups: ReadonlyArray<{ arm: string; label?: string; kind?: GroupKind | string }>
  /** Main-goal comparisons; `ci` is the interval the verdict used (adjusted in a test). */
  comparisons: ReadonlyArray<{ arm: string; lift?: unknown; ci?: unknown; significant?: unknown; chanceToWin?: unknown }>
  /** The shipped version of a rollout. */
  winnerArm?: string | null
  /** The first failing must-not-get-worse goal, in stored order. */
  failingGuardrail?: string
  /** The round is over (stopped, decided or archived), so "collecting" is no longer true. */
  ended?: boolean
  /** Where the reader can refresh results: `here` (a Refresh results button on the same
   * screen; the default, and the wording stored with new results), `results-page` (a manager
   * elsewhere), `ask` (someone who cannot refresh) or `developer` (nothing to refresh, such as
   * a decided round's frozen result). Only the unavailable result's next step depends on it. */
  refresh?: RefreshMode
}

export type RefreshMode = 'here' | 'results-page' | 'ask' | 'developer'

export type WordedVerdict = Verdict & {
  /** False when a needed fact was missing and the stored sentences are shown instead. */
  reworded: boolean
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined
/** The verdict's own rounding: whole percentages, as the stored sentences always used. */
const whole = (value: number): number => Math.round(value * 100)
const signed = (rounded: number): string => `${rounded >= 0 ? '+' : ''}${rounded}%`

function list(labels: string[]): string {
  return labels.length < 2 ? labels[0]! : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)!}`
}

/** "Goal 12% higher (likely between 3% and 21%)" from a stored change and interval.
 * Returns null when any number is missing, or when the change rounds to zero (no direction to state).
 * `settled` says the stored, unrounded range lies wholly on the change's side of zero (as the
 * analysis judged significance); rounding for display never decides it. When it is false the
 * direction is not clear, and a rollout sentence must not state one as fact. */
function changeWords(goal: string | undefined, lift: unknown, ci: unknown): { goal: string; change: string; direction: string; settled: boolean; range: string } | null {
  if (!goal || !finite(lift) || !Array.isArray(ci) || ci.length !== 2 || !finite(ci[0]) || !finite(ci[1])) return null
  const change = whole(lift)
  if (change === 0) return null
  const low = whole(ci[0])
  const high = whole(ci[1])
  const sameSide = low !== 0 && high !== 0 && Math.sign(low) === Math.sign(change) && Math.sign(high) === Math.sign(change)
  const [near, far] = [Math.abs(low), Math.abs(high)].sort((a, b) => a - b)
  return {
    goal, settled: (ci[0] > 0 && lift > 0) || (ci[1] < 0 && lift < 0),
    change: W.change(goal, `${Math.abs(change)}%`, change > 0),
    direction: W.direction(`${Math.abs(change)}%`, change > 0),
    // Crossing zero keeps the stored signed form; dropping the signs would hide a possible decline.
    range: sameSide ? W.range(`${near}%`, `${far}%`) : W.range(signed(low), signed(high)),
  }
}

/** The stopped form of the stored "so far" counts; the numbers are untouched. */
export function stoppedDetail(detail: string): string {
  return detail.replace(/\b(Smallest group|Fewest conversions) so far:/g, '$1:').replace(/ people it needs\./g, ' people it needed.')
}

function sentence(verdict: Verdict, facts: VerdictWordingFacts): { finding: string; action: string | null; detail: string } | null {
  const control = text(facts.controlLabel)
  const refresh = facts.refresh ?? 'here'
  const label = (arm: string | null | undefined) => arm == null ? undefined : text(facts.groups.find(group => group.arm === arm)?.label)
  const kind = (arm: string) => facts.groups.find(group => group.arm === arm)?.kind
  const variants = facts.comparisons.filter(item => kind(item.arm) === 'variant')
  const named = (items: typeof variants) => {
    const labels = items.map(item => label(item.arm))
    return labels.length && labels.every(Boolean) ? labels as string[] : null
  }
  const better = variants.filter(item => item.significant === 'better')
  const worse = variants.filter(item => item.significant === 'worse')
  switch (verdict.code) {
    case 'unavailable': {
      const goal = text(facts.goal)
      return goal ? { finding: W.unavailable(goal), action: refresh === 'here' ? W.unavailableAction : W.unavailableActionElsewhere[refresh], detail: '' } : null
    }
    case 'data-problem':
      return verdict.action ? { finding: W.dataProblem, action: verdict.action, detail: '' } : null
    case 'guardrail-failing': {
      const version = label(verdict.worstArm)
      const goal = text(facts.failingGuardrail)
      return version && goal ? { finding: W.harm(version, goal), action: null, detail: '' } : null
    }
    case 'collecting':
      return facts.ended || verdict.finding === W.stoppedEarly
        // The control's own name goes in before the stopped rewrite drops "so far".
        ? { finding: W.stoppedEarly, action: null, detail: stoppedDetail(control ? verdictControlCopy(verdict.detail, control) : verdict.detail) }
        : { finding: verdict.finding, action: verdict.action, detail: verdict.detail }
    case 'original-better':
      return control ? { finding: W.originalBetter(control), action: W.decideFor(control), detail: W.everyOtherWorse } : null
    case 'worse-none-better': {
      const names = named(worse)
      return control && names && !better.length
        ? { finding: W.worseNoneBetter(list(names), names.length, control), action: W.decideOrRestart(control, names.length), detail: '' } : null
    }
    case 'winner': {
      const best = label(verdict.recommendedArm)
      const comparison = facts.comparisons.find(item => item.arm === verdict.recommendedArm)
      if (!best || !comparison || comparison.significant !== 'better') return null
      if (better.length >= 2) return control ? { finding: W.severalWinners(better.length, control, best), action: null, detail: '' } : null
      if (facts.method === 'bayesian') {
        const chance = comparison.chanceToWin
        if (!finite(chance) || chance < 0 || chance > 1) return null
        // The stored sentence floored to whole percentages and capped the display at 99%.
        const words = chance >= 0.995 ? W.moreThan('99%') : `${Math.floor(chance * 100)}%`
        return { finding: W.likelyWinner(best, words), action: null, detail: '' }
      }
      if (facts.method !== 'sequential') return null
      const words = changeWords(text(facts.goal), comparison.lift, comparison.ci)
      // A winner is significant by its verdict, so its sentence always states the direction.
      return words ? { finding: W.winning(best, words.change, words.range), action: null, detail: '' } : null
    }
    case 'mixed': {
      const up = named(better)
      const down = named(worse)
      return up && down ? { finding: W.mixed(list(up), list(down)), action: W.mixedAction, detail: '' } : null
    }
    case 'keep-running':
      return { finding: verdict.finding, action: verdict.action, detail: '' }
    case 'no-difference':
      return { finding: W.noDifference, action: verdict.action, detail: '' }
    case 'rollout-collecting':
      return { finding: verdict.finding, action: verdict.action, detail: '' }
    case 'rollout-readout': {
      const winner = label(facts.winnerArm)
      const comparison = facts.comparisons.find(item => item.arm === facts.winnerArm)
      const words = comparison ? changeWords(text(facts.goal), comparison.lift, comparison.ci) : null
      if (!winner || !control || !words) return null
      return { finding: words.settled ? W.sinceShipping(winner, words.change, control, words.range)
        : W.sinceShippingUnclear(winner, words.goal, words.direction, control, words.range), action: null, detail: '' }
    }
    default:
      return null
  }
}

/** The wording to show for a verdict, derived only from stored facts. The verdict's
 * code, row, recommended version and every stored number pass through unchanged; when a
 * needed fact is missing the stored sentences are returned (with the frozen control name,
 * as the page always showed them). */
export function wordVerdict(verdict: Verdict, facts: VerdictWordingFacts): WordedVerdict {
  const control = text(facts.controlLabel)
  const copy = (value: string) => control ? verdictControlCopy(value, control) : value
  const worded = typeof verdict.finding === 'string' && typeof verdict.detail === 'string' ? sentence(verdict, facts) : null
  const finding = copy(worded ? worded.finding : verdict.finding)
  const action = worded ? worded.action : verdict.action
  const shownAction = action === null ? null : copy(action)
  return {
    ...verdict, finding, action: shownAction, headline: finding + (shownAction ? ` ${shownAction}` : ''),
    detail: copy(worded ? worded.detail : verdict.detail), reworded: worded !== null,
  }
}

/** Facts for a stored snapshot, with the version names and kinds of its round. */
export function snapshotWordingFacts(snapshot: Pick<Snapshot, 'phaseKind' | 'method' | 'metrics' | 'guardrails'> & { winnerArm?: string | null },
  context: { groups: VerdictWordingFacts['groups']; controlLabel?: string; ended?: boolean; refresh?: RefreshMode }): VerdictWordingFacts {
  const metrics = Array.isArray(snapshot.metrics) ? snapshot.metrics : []
  const primary = metrics.find(metric => metric?.role === 'primary')
  const failing = Array.isArray(snapshot.guardrails) ? snapshot.guardrails.find(item => item?.status === 'failing') : undefined
  return {
    phaseKind: snapshot.phaseKind, method: snapshot.method, goal: primary?.name, controlLabel: context.controlLabel,
    groups: context.groups, ended: context.ended, refresh: context.refresh, winnerArm: snapshot.winnerArm,
    // A null or malformed stored comparison is skipped; the sentence that needs it falls back.
    comparisons: Array.isArray(primary?.comparisons)
      ? primary.comparisons.flatMap(item => item && typeof item === 'object' ? [{ ...item, ci: item.ciAdjusted }] : []) : [],
    ...(failing ? { failingGuardrail: metrics.find(metric => metric?.metricId === failing.metricId)?.name } : {}),
  }
}

/** The worded verdict of a stored snapshot: the one sentence every screen shows for it. */
export function wordSnapshotVerdict(snapshot: Pick<Snapshot, 'verdict' | 'phaseKind' | 'method' | 'metrics' | 'guardrails'> & { winnerArm?: string | null },
  context: Parameters<typeof snapshotWordingFacts>[1]): WordedVerdict {
  return wordVerdict(snapshot.verdict, snapshotWordingFacts(snapshot, context))
}
