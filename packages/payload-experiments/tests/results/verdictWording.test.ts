import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { computeVerdict, type VerdictInput } from '../../src/results/verdict.js'
import { snapshotWordingFacts, stoppedDetail, wordVerdict, type VerdictWordingFacts } from '../../src/results/verdictWording.js'
import { verdictControlCopy } from '../../src/testSurface/copy/results.js'
import type { Snapshot } from '../../src/types/snapshot.js'

// The shared CORE-13/admin fixtures are results stored by the old verdict writer,
// so each one is an "old result" whose verdict and numbers must survive rewording.
const fixtures = new URL('../_fixtures/snapshots/', import.meta.url)
const names = readdirSync(fixtures).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).sort()
const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, fixtures), 'utf8')) as T
const stored = (name: string) => read<Snapshot>(`${name}.json`)
function input(name: string): VerdictInput {
  const value = read<VerdictInput>(`inputs/${name}.json`)
  value.primary.direction = 'increase'
  return value
}
/** The round's version names and kinds, as the results page passes them. */
function context(name: string, ended = input(name).status === 'stopped') {
  const value = input(name)
  return { groups: value.exposures.perArm.map(item => ({ arm: item.arm, label: item.label, kind: item.kind })), controlLabel: value.originalLabel, ended }
}
type WordingContext = { groups: VerdictWordingFacts['groups']; controlLabel?: string; ended?: boolean; refresh?: VerdictWordingFacts['refresh'] }
function shown(snapshot: Snapshot, ctx: WordingContext) {
  return wordVerdict(snapshot.verdict, snapshotWordingFacts(snapshot, ctx))
}
/** What the page showed before: the stored sentences with the frozen control name. */
function before(snapshot: Snapshot, control: string) {
  return { headline: verdictControlCopy(snapshot.verdict.headline, control), detail: verdictControlCopy(snapshot.verdict.detail, control) }
}

type NumberToken = { sign: '' | '+' | '-'; value: string; percent: boolean }
function numbers(text: string): NumberToken[] {
  return [...text.matchAll(/([+-]?)(\d+(?:\.\d+)?)(%?)/g)].map(([, sign, value, percent]) => ({ sign: sign as NumberToken['sign'], value: value!, percent: percent === '%' }))
}
/** Every number shown before is shown again, identically: either the same signed token,
 * or the same magnitude with a direction word that says the same sign; and no number appears
 * that the old sentence did not have. */
function expectSameNumbers(old: string, next: string) {
  const tokens = numbers(next)
  const before = numbers(old)
  for (const token of tokens) {
    expect(before.some(item => item.value === token.value && item.percent === token.percent && (token.sign === '' || item.sign === token.sign)),
      `new number ${token.sign}${token.value}${token.percent ? '%' : ''} in "${next}" that "${old}" did not have`).toBe(true)
  }
  for (const token of numbers(old)) {
    const exact = tokens.some(item => item.sign === token.sign && item.value === token.value && item.percent === token.percent)
    if (exact || token.sign === '') {
      expect(exact || tokens.some(item => item.value === token.value && item.percent === token.percent), `${token.sign}${token.value} from "${old}" in "${next}"`).toBe(true)
      continue
    }
    expect(tokens.some(item => item.sign === '' && item.value === token.value && item.percent === token.percent), `${token.sign}${token.value} in "${next}"`).toBe(true)
    expect(next, `direction of ${token.sign}${token.value}`).toMatch(token.sign === '+' ? /\bhigher\b/ : /\blower\b/)
  }
}

const NEW_HEADLINES: Record<string, string> = {
  R1: "Results can't be shown: Registrations couldn't be read. Refresh results. If this keeps happening, contact a developer.",
  R2: 'Since shipping Shorter form: collecting data (360 of 1000 people, 144 of 150 conversions).',
  R3: 'Since shipping Shorter form: Registrations 12% higher than for people still seeing Original (likely between 3% and 21%).',
  T1: "Results can't be shown: Registrations couldn't be read. Refresh results. If this keeps happening, contact a developer.",
  T2: "Data problem: visitors aren't being split the way you set. Don't trust these results. Ask a developer to check for caching, a page placed twice, or automated traffic.",
  T3: 'Stop: Shorter form is making Completed lessons worse.',
  'T4-stopped': 'Stopped before enough data was collected.',
  T4: 'Collecting data.',
  T5: 'Original is better. Decide for Original.',
  T6: 'Shorter form is worse than Original, and no version did better. Decide for Original, or start a new round without it.',
  'T7-adjusted': 'Shorter form is winning: Registrations 12% higher (likely between 1% and 24%).',
  'T7-bayesian': 'Shorter form is winning: 97% chance of being better.',
  'T7-several': "Both versions beat Original. Guided form improved more, but they weren't compared with each other.",
  T7: 'Shorter form is winning: Registrations 12% higher (likely between 1% and 23%).',
  T8: 'Mixed results: Shorter form did better, Guided form did worse. Look at each version before deciding.',
  'T9-infeasible': 'A clear answer would take more than 90 days at this traffic. Consider a bigger change or a different metric.',
  T9: 'No clear winner yet. Keep running to the planned end date.',
  T10: 'No clear difference found with this much data.',
}

describe('old stored results keep their verdict and numbers (owner, Dec 24)', () => {
  test('the fixtures cover every verdict code', () => {
    const codes = new Set(names.map(name => stored(name).verdict.code))
    expect([...codes].sort()).toEqual(['collecting', 'data-problem', 'guardrail-failing', 'keep-running', 'mixed', 'no-difference',
      'original-better', 'rollout-collecting', 'rollout-readout', 'unavailable', 'winner', 'worse-none-better'])
    expect(Object.keys(NEW_HEADLINES).sort()).toEqual(names)
  })

  test.each(names)('%s: same verdict, same numbers, new wording', name => {
    const snapshot = stored(name)
    const ctx = context(name)
    const old = before(snapshot, ctx.controlLabel)
    const next = shown(snapshot, ctx)
    const { row, code, recommendedArm, guardrailLine, worstArm } = snapshot.verdict
    expect({ row: next.row, code: next.code, recommendedArm: next.recommendedArm, guardrailLine: next.guardrailLine, worstArm: next.worstArm })
      .toEqual({ row, code, recommendedArm, guardrailLine, worstArm })
    expect(next.reworded).toBe(true)
    expect(next.headline).toBe(NEW_HEADLINES[name])
    expect(next.headline).toBe(next.finding + (next.action ? ` ${next.action}` : ''))
    expectSameNumbers(old.headline, next.headline)
    // A dropped detail only ever repeated the headline; it carried no number.
    expectSameNumbers(`${old.headline} ${old.detail}`, `${next.headline} ${next.detail}`)
    expect(`${next.headline} ${next.detail}`).not.toMatch(/\b(statistically|CI|holdout|variants?|arms?|phases?)\b/i)
  })

  test.each(names)('%s: the stored snapshot is not changed', name => {
    const snapshot = stored(name)
    const copy = structuredClone(snapshot)
    shown(snapshot, context(name))
    expect(snapshot).toEqual(copy)
  })
})

describe('new results store the same wording the page shows', () => {
  test.each(names)('%s', name => {
    const value = input(name)
    const verdict = computeVerdict(value)
    const page = shown(stored(name), context(name))
    const { reworded: _reworded, ...expected } = page
    if (name === 'T4-stopped') {
      // The old writer dropped the counts from a stopped result, so its page keeps the old
      // sentence; a new stopped result keeps the counts, worded in the past tense.
      expect(page.detail).toBe('More people or conversions are needed before drawing a conclusion.')
      expect(verdict).toEqual({ ...expected, detail: 'Smallest group: Shorter form, 360 of the 1000 people it needed. Fewest conversions: Shorter form, 37 of the 150 needed.' })
    } else expect(verdict).toEqual(expected)
    expect(verdict.headline).toBe(verdict.finding + (verdict.action ? ` ${verdict.action}` : ''))
    // Showing a newly stored result again changes nothing.
    const again = wordVerdict(verdict, snapshotWordingFacts(stored(name), context(name)))
    expect({ ...again, reworded: undefined }).toEqual({ ...verdict, reworded: undefined })
  })
})

describe('a stored result without a needed number shows its old sentence', () => {
  const legacy = (name: string, change: (snapshot: Snapshot) => void, ctx: Partial<WordingContext> = {}) => {
    const snapshot = stored(name)
    change(snapshot)
    const facts = { ...context(name), ...ctx }
    // Without a control name the page showed the stored sentences exactly as stored.
    const old = facts.controlLabel ? before(snapshot, facts.controlLabel) : { headline: snapshot.verdict.headline, detail: snapshot.verdict.detail }
    return { snapshot, old, next: shown(snapshot, facts) }
  }
  const primary = (snapshot: Snapshot) => snapshot.metrics.find(metric => metric.role === 'primary')!
  test.each<[string, string, (snapshot: Snapshot) => void, Partial<WordingContext>?]>([
    ['an unbounded interval', 'T7', snapshot => { primary(snapshot).comparisons[0]!.ciAdjusted = [null, 0.23] }],
    ['a missing comparison', 'T7', snapshot => { primary(snapshot).comparisons = [] }],
    ['a non-finite change', 'T7', snapshot => { primary(snapshot).comparisons[0]!.lift = Number.NaN }],
    ['a change that rounds to zero', 'T7', snapshot => { primary(snapshot).comparisons[0]!.lift = 0.004 }],
    ['a missing goal name', 'T7', snapshot => { primary(snapshot).name = ' ' }],
    ['a missing main goal', 'T7', snapshot => { snapshot.metrics = snapshot.metrics.filter(metric => metric.role !== 'primary') }],
    ['a missing chance to win', 'T7-bayesian', snapshot => { delete primary(snapshot).comparisons[0]!.chanceToWin }],
    ['a missing harmed version', 'T3', snapshot => { delete snapshot.verdict.worstArm }],
    ['a missing failing goal', 'T3', snapshot => { snapshot.guardrails = [] }],
    ['a rollout without its shipped version', 'R3', snapshot => { delete (snapshot as Partial<Snapshot>).winnerArm }],
    ['a rollout with an unbounded interval', 'R3', snapshot => { primary(snapshot).comparisons[0]!.ciAdjusted = [0.03, null] }],
    ['an unknown verdict code', 'T7', snapshot => { (snapshot.verdict as { code: string }).code = 'future-code' }],
    ['unnamed versions', 'T6', () => {}, { groups: [{ arm: 'control', kind: 'control' }, { arm: 'variantA', kind: 'variant' }, { arm: 'variantB', kind: 'variant' }] }],
    ['unknown version kinds', 'T8', () => {}, { groups: [{ arm: 'variantA', label: 'Shorter form' }, { arm: 'variantB', label: 'Guided form' }] }],
    ['a missing Original name', 'T5', () => {}, { controlLabel: undefined }],
    ['a winner the comparisons do not support', 'T7', snapshot => { primary(snapshot).comparisons[0]!.significant = 'none' }],
  ])('%s (%s)', (_case, name, change, ctx) => {
    const { snapshot, old, next } = legacy(name, change, ctx)
    expect(next.reworded).toBe(false)
    expect(next.headline).toBe(old.headline)
    expect(next.detail).toBe(old.detail)
    expect({ row: next.row, code: next.code, recommendedArm: next.recommendedArm }).toEqual({ row: snapshot.verdict.row, code: snapshot.verdict.code, recommendedArm: snapshot.verdict.recommendedArm })
  })

  test('a stored stopped result without counts keeps its old detail', () => {
    const next = shown(stored('T4-stopped'), context('T4-stopped'))
    expect(next.headline).toBe('Stopped before enough data was collected.')
    expect(next.detail).toBe(stored('T4-stopped').verdict.detail)
  })
})

describe('finding 12: a stopped test no longer says "Collecting data."', () => {
  test('the last running result of a stopped round reads as stopped early, with the same counts', () => {
    const snapshot = stored('T4')
    const next = shown(snapshot, context('T4', true))
    expect(next.headline).toBe('Stopped before enough data was collected.')
    expect(next.detail).toBe('Smallest group: Shorter form, 360 of the 1000 people it needed. Fewest conversions: Shorter form, 37 of the 150 needed.')
    expectSameNumbers(snapshot.verdict.detail, next.detail)
    expect({ code: next.code, row: next.row, recommendedArm: next.recommendedArm }).toEqual({ code: 'collecting', row: 4, recommendedArm: null })
  })
  test('a running round still says it is collecting', () => {
    const next = shown(stored('T4'), context('T4', false))
    expect(next.headline).toBe('Collecting data.')
    expect(next.detail).toBe(stored('T4').verdict.detail)
  })
  test('the past-tense counts are idempotent and leave other sentences alone', () => {
    const detail = stored('T4').verdict.detail
    expect(stoppedDetail(stoppedDetail(detail))).toBe(stoppedDetail(detail))
    expect(stoppedDetail('More people or conversions are needed before drawing a conclusion.')).toBe('More people or conversions are needed before drawing a conclusion.')
  })
})

describe('direction words follow the stored sign', () => {
  const facts = (comparison: VerdictWordingFacts['comparisons'][number], phaseKind: 'test' | 'rollout' = 'test'): VerdictWordingFacts => ({
    phaseKind, method: 'sequential', goal: 'Time to finish', controlLabel: 'Original', winnerArm: phaseKind === 'rollout' ? 'variantA' : null,
    groups: [{ arm: 'control', label: 'Original', kind: 'control' }, { arm: 'variantA', label: 'Short form', kind: 'variant' }],
    comparisons: [comparison],
  })
  test('a lower-is-better winner says lower, with the range in plain magnitudes', () => {
    const verdict = computeVerdict({ ...input('T7'), primary: { ...input('T7').primary, direction: 'decrease', comparisons: [
      { arm: 'variantA', label: 'Shorter form', significant: 'better', lift: -0.12, ci: [-0.24, -0.01] }] } })
    expect(verdict.headline).toBe('Shorter form is winning: Registrations 12% lower (likely between 1% and 24%).')
  })
  test('a rollout range that crosses zero keeps its signs and states no settled direction', () => {
    const verdict = wordVerdict({ ...stored('R3').verdict }, facts({ arm: 'variantA', lift: 0.05, ci: [-0.02, 0.12], significant: 'none' }, 'rollout'))
    expect(verdict.headline).toBe('Since shipping Short form: no clear change in Time to finish yet compared with people still seeing Original (5% higher so far, likely between -2% and +12%).')
    expect(verdict.headline).not.toMatch(/Time to finish 5% higher than/)
    expectSameNumbers('Since shipping Short form: +5% vs the holdout (CI -2% to +12%).', verdict.headline)
  })
  test('a rollout range on one side of zero states the direction', () => {
    const verdict = wordVerdict({ ...stored('R3').verdict }, facts({ arm: 'variantA', lift: -0.05, ci: [-0.09, -0.01], significant: 'better' }, 'rollout'))
    expect(verdict.headline).toBe('Since shipping Short form: Time to finish 5% lower than for people still seeing Original (likely between 1% and 9%).')
    expectSameNumbers('Since shipping Short form: -5% vs the holdout (CI -9% to -1%).', verdict.headline)
  })
  test('a rollout range above zero before rounding states the direction, with its numbers unchanged', () => {
    const verdict = wordVerdict({ ...stored('R3').verdict }, facts({ arm: 'variantA', lift: 0.05, ci: [0.001, 0.1], significant: 'better' }, 'rollout'))
    expect(verdict.headline).toBe('Since shipping Short form: Time to finish 5% higher than for people still seeing Original (likely between +0% and +10%).')
    expectSameNumbers('Since shipping Short form: +5% vs the holdout (CI +0% to +10%).', verdict.headline)
  })
  test('a rollout range that crosses zero before rounding is not settled, even when it rounds to zero', () => {
    const verdict = wordVerdict({ ...stored('R3').verdict }, facts({ arm: 'variantA', lift: 0.05, ci: [-0.004, 0.1], significant: 'none' }, 'rollout'))
    expect(verdict.headline).toBe('Since shipping Short form: no clear change in Time to finish yet compared with people still seeing Original (5% higher so far, likely between +0% and +10%).')
  })
  test('a stored winner whose lower bound rounds to zero still reads as winning, with the same numbers', () => {
    const snapshot = stored('T7')
    Object.assign(snapshot.metrics.find(metric => metric.role === 'primary')!.comparisons[0]!, { lift: 0.12, ciAdjusted: [0.003, 0.23] })
    const next = shown(snapshot, context('T7'))
    expect(next.headline).toBe('Shorter form is winning: Registrations 12% higher (likely between +0% and +23%).')
    expectSameNumbers('Shorter form is statistically better: +12% (CI +0% to +23%).', next.headline)
    expect({ code: next.code, recommendedArm: next.recommendedArm }).toEqual({ code: 'winner', recommendedArm: snapshot.verdict.recommendedArm })
  })
  test('more than 99% keeps the stored cap', () => {
    const snapshot = stored('T7-bayesian')
    snapshot.metrics.find(metric => metric.role === 'primary')!.comparisons[0]!.chanceToWin = 0.999
    expect(shown(snapshot, context('T7-bayesian')).headline).toBe('Shorter form is winning: more than 99% chance of being better.')
  })
})

describe('review findings, Dec 25', () => {
  const primary = (snapshot: Snapshot) => snapshot.metrics.find(metric => metric.role === 'primary')!
  test('an old stopped result keeps the control\'s own name in its counts', () => {
    const snapshot = stored('T4')
    snapshot.verdict.detail = 'Smallest group so far: Original, 40 of the 100 people it needs.'
    const next = shown(snapshot, { ...context('T4', true), controlLabel: 'Original form',
      groups: [{ arm: 'control', label: 'Original form', kind: 'control' }, { arm: 'variantA', label: 'Shorter form', kind: 'variant' }] })
    expect(next.headline).toBe('Stopped before enough data was collected.')
    expect(next.detail).toBe('Smallest group: Original form, 40 of the 100 people it needed.')
    expectSameNumbers(snapshot.verdict.detail, next.detail)
  })
  test('the control name is applied to the stopped form of the counts too', () => {
    expect(verdictControlCopy('Smallest group: Original, 40 of the 100 people it needed.', 'Original form'))
      .toBe('Smallest group: Original form, 40 of the 100 people it needed.')
  })
  test('a null stored comparison falls back instead of throwing', () => {
    const snapshot = stored('T7')
    ;(primary(snapshot).comparisons as unknown[]) = [null]
    const next = shown(snapshot, context('T7'))
    expect(next.reworded).toBe(false)
    expect(next.headline).toBe(before(snapshot, context('T7').controlLabel).headline)
  })
  test('a stored lower-is-better winner reads lower, with the same numbers', () => {
    const snapshot = stored('T7')
    const comparison = primary(snapshot).comparisons[0]!
    snapshot.verdict = { ...snapshot.verdict, finding: 'Shorter form is statistically better: -12% (CI -24% to -1%).' }
    snapshot.verdict.headline = snapshot.verdict.finding + (snapshot.verdict.action ? ` ${snapshot.verdict.action}` : '')
    Object.assign(comparison, { lift: -0.12, ciAdjusted: [-0.24, -0.01] })
    const next = shown(snapshot, context('T7'))
    expect(next.headline).toBe('Shorter form is winning: Registrations 12% lower (likely between 1% and 24%).')
    expectSameNumbers(snapshot.verdict.headline, next.headline)
    expect({ code: next.code, recommendedArm: next.recommendedArm }).toEqual({ code: 'winner', recommendedArm: snapshot.verdict.recommendedArm })
  })
  test('a stored rollout goes through the stored facts with the same numbers', () => {
    const snapshot = stored('R3')
    const next = shown(snapshot, context('R3'))
    expect(next.headline).toBe(NEW_HEADLINES.R3)
    expectSameNumbers(before(snapshot, context('R3').controlLabel).headline, next.headline)
  })
  test.each([
    ['here', 'Refresh results. If this keeps happening, contact a developer.'],
    ['results-page', "Refresh results on the test's results page. If this keeps happening, contact a developer."],
    ['ask', 'Ask whoever manages this test to refresh the results. If this keeps happening, contact a developer.'],
    ['developer', 'Ask a developer to check this goal.'],
  ] as const)('an unavailable result names a step people can take (%s)', (refresh, action) => {
    const next = shown(stored('T1'), { ...context('T1'), refresh })
    expect(next.action).toBe(action)
    expect(next.code).toBe('unavailable')
  })
  test('a decided round counts as over; a paused one does not', () => {
    expect(computeVerdict({ ...input('T4'), status: 'decided' }).finding).toBe('Stopped before enough data was collected.')
    expect(computeVerdict({ ...input('T4'), status: 'running' }).finding).toBe('Collecting data.')
  })
  test('the old sentence is the fallback for a stored result without counts', () => {
    expectSameNumbers('360 of 1000', 'Smallest group: 360 of the 1000 people it needed.')
    expect(() => expectSameNumbers('360 of 1000', '360 of 1000 and 12%')).toThrow()
  })
})
