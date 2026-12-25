import { expect, test } from 'vitest'
import {
  armRows, cappedCell, collectingLine, dataQuality, defaultRound,
  powerLine, rolloutLine, roundOptions, runningPlanLine, verdictCard, verdictLabel,
} from '../../../src/testSurface/results/results.model.js'
import { RESULTS_COPY } from '../../../src/testSurface/copy/results.js'
import { snapshotWordingFacts, wordVerdict } from '../../../src/results/verdictWording.js'
import { formatCI } from '../../../src/testSurface/results/format.js'
import { createDateFormatter } from '../../../src/testSurface/format/date.js'
import { roundProgress } from '../../../src/testSurface/format/roundProgress.js'
import { fixture, fixtures, legacyFixture, makeSnapshot, phaseFor, revenueSnapshot } from './fixtures.js'

const groupsFor = (name: string) => phaseFor(fixture(name)).arms.map(arm => ({ arm: arm.key, label: arm.label, kind: arm.kind }))
function worded(name: string, ended = false) {
  const snapshot = fixture(name)
  return wordVerdict(snapshot.verdict, snapshotWordingFacts(snapshot, { groups: groupsFor(name), controlLabel: 'Original form', ended }))
}
test.each(Object.keys(fixtures))('%s shows the stored verdict in its plain wording', name => {
  const snapshot = fixture(name)
  const shown = worded(name)
  expect(verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: 'Shorter form', groups: groupsFor(name), controlLabel: 'Original form' })).toEqual({
    headline: shown.headline, detail: shown.detail,
    ...(snapshot.verdict.guardrailLine === undefined ? {} : { guardrailLine: snapshot.verdict.guardrailLine }),
  })
  expect(shown.reworded).toBe(true)
  expect(verdictLabel(snapshot)).toBeTruthy()
})
test('without version names the card shows the stored sentences', () => {
  const snapshot = fixture('T7')
  expect(verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: 'Shorter form' })).toMatchObject({ headline: snapshot.verdict.headline })
})
test('a collecting result of a round that is over reads as stopped early', () => {
  expect(verdictCard({ snapshot: fixture('T4'), isDecidedTestRound: false, winnerLabel: '', groups: groupsFor('T4'), ended: true }))
    .toMatchObject({ headline: 'Stopped before enough data was collected.' })
})
test.each(['T3', 'T5', 'T6', 'T8', 'T9'])('decided %s reads the pinned finding and detail without action wording', name => {
  const decisionSnapshot = fixture(name)
  const model = verdictCard({ snapshot: fixture('R3'), decisionSnapshot, isDecidedTestRound: true, winnerLabel: 'Original form', groups: groupsFor(name), controlLabel: 'Original form' })
  const shown = worded(name, true)
  expect(model).toEqual({ title: 'Decided: Original form', finding: shown.finding, detail: shown.detail || null })
  expect(model).not.toHaveProperty('action')
  expect(model).not.toHaveProperty('headline')
  if (shown.action) expect(JSON.stringify(model)).not.toContain(shown.action)
})
test('a missing pinned snapshot does not substitute the current finding', () => {
  expect(verdictCard({ snapshot: fixture('R3'), isDecidedTestRound: true, winnerLabel: 'Shorter form' }))
    .toEqual({ title: 'Decided: Shorter form', finding: null, detail: null })
})
test('absent guardrail line stays absent', () => {
  const snapshot = makeSnapshot({ guardrails: [] })
  expect(snapshot.verdict.guardrailLine).toBeDefined()
  delete snapshot.verdict.guardrailLine
  expect(verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: '' })).not.toHaveProperty('guardrailLine')
})

test('decided and archived open their decision round; other statuses open the newest round', () => {
  const testPhase = phaseFor(fixture('T7'))
  const rollout = { ...phaseFor(fixture('R3')), phase: 3 }
  const phases = [rollout, testPhase, { ...testPhase, phase: 2 }]
  expect(defaultRound({ phases, status: 'decided', decision: { phase: 1 } })).toBe(1)
  expect(defaultRound({ phases, status: 'archived', decision: { phase: 1 } })).toBe(1)
  for (const status of ['draft', 'running', 'stopped'] as const) expect(defaultRound({ phases, status, decision: { phase: 1 } })).toBe(3)
  expect(defaultRound({ phases: [], status: 'draft' })).toBeNull()
  expect(roundOptions([testPhase, rollout])).toEqual([
    { value: 1, label: 'Round 1 · during the test' }, { value: 3, label: 'Round 3 · after shipping' },
  ])
})
test.each(Object.keys(fixtures))('%s rows keep round order and stored labels; holdout never has comparisons', name => {
  const snapshot = fixture(name)
  const phase = phaseFor(snapshot)
  phase.arms.reverse()
  const rows = armRows({ snapshot, phase, metricId: 'registrations' })
  expect(rows.map(row => row.key)).toEqual(phase.arms.map(arm => arm.key))
  expect(rows.map(row => row.label)).toEqual(phase.arms.map(arm => arm.label))
  const holdout = rows.find(row => row.key === 'holdout')!
  expect(holdout.baseline).toBe(snapshot.phaseKind === 'rollout' ? 'Holdout · baseline' : 'Measured, not compared')
  expect(holdout).not.toHaveProperty('comparison')
  if (snapshot.phaseKind === 'test') expect(rows.find(row => row.key === 'control')?.baseline).toBe('Original form')
  else {
    const winner = rows.find(row => row.key !== 'holdout')!
    expect(winner).not.toHaveProperty('baseline')
    expect(winner.comparison !== undefined).toBe(snapshot.metrics[0]!.comparisons.some(comparison => comparison.arm === winner.key))
  }
})
test('sequential comparisons keep raw p separate and include adjusted values only for differing alpha', () => {
  const snapshot = fixture('T7-adjusted')
  const comparison = snapshot.metrics[0]!.comparisons[0]!
  comparison.pValue = 0.01
  comparison.pValueAdjusted = 0.03
  const row = armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })[1]!
  expect(row.comparison).toEqual({ method: 'sequential', lift: '+12.0%', ci: formatCI(comparison.ci), adjustedCI: formatCI(comparison.ciAdjusted), pValue: '0.01', pValueAdjusted: '0.03', significance: 'Better' })
  delete comparison.pValueAdjusted
  expect(armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })[1]!.comparison).toHaveProperty('pValue', '0.01')
  expect(armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })[1]!.comparison).not.toHaveProperty('pValueAdjusted')
  comparison.pValueAdjusted = 0.03
  snapshot.alphaAdjusted = snapshot.alpha
  expect(armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })[1]!.comparison).not.toHaveProperty('adjustedCI')
  expect(armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })[1]!.comparison).not.toHaveProperty('pValueAdjusted')
})
test('Bayesian results use stored chance to win, CI and risk', () => {
  const snapshot = fixture('T7-bayesian')
  const row = armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })[1]!
  expect(row.comparison).toEqual({ method: 'bayesian', chanceToWin: '97.8%', ci: formatCI(snapshot.metrics[0]!.comparisons[0]!.ci), risk: '—', significance: 'Better' })
  expect(row.comparison).not.toHaveProperty('pValue')
  expect(row.comparison).not.toHaveProperty('lift')
  snapshot.metrics[0]!.comparisons[0]!.risk = 0.002
  expect(armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })[1]!.comparison).toHaveProperty('risk', '0.2%')
})
test('several winners retain their own comparisons and server headline', () => {
  const snapshot = fixture('T7-several')
  const rows = armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })
  expect(rows.filter(row => row.comparison?.significance === 'Better').map(row => row.key)).toEqual(['variantA', 'variantB'])
  expect(verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: '' })).toHaveProperty('headline', snapshot.verdict.headline)
})
test.each(['running', 'stopped'] as const)('row 4 omits duplicate counts when %s', status => {
  const snapshot = fixture(status === 'stopped' ? 'T4-stopped' : 'T4')
  expect(collectingLine({ snapshot, phaseKind: 'test', status })).toBeNull()
})
test('rollout collecting counts retain the frozen minimum and include the holdout', () => {
  const snapshot = fixture('R2')
  const input = { snapshot, phaseKind: snapshot.phaseKind, status: 'decided' as const }
  expect(collectingLine(input, { minExposuresPerArm: 2000 })).toBe('360 of 1,000 people, 144 of 150 conversions')
  const phase = phaseFor(snapshot)
  snapshot.metrics[0]!.perArm.find(group => group.arm === 'holdout')!.converters = 20
  expect(collectingLine(input, { phase })).toBe('360 of 1,000 people, 20 of 150 conversions')
})
const planned = 'Keep running to the planned end (Dec 11, 2026).'
const formatDate = createDateFormatter('America/New_York')
const startedAt = '2026-11-14T00:30:00Z' // Nov 13 at 7:30 p.m. in New York.

test.each([
  ['2026-11-14T00:45:00Z', 1, 28],
  ['2026-12-05T00:45:00Z', 22, 7],
  ['2026-12-12T00:30:00Z', 28, 0],
  ['2026-12-20T00:30:00Z', 28, 0],
] as const)('the evening start produces Day %s from the same plan', (now, day, daysToGo) => {
  const progress = roundProgress(startedAt, 28, Date.parse(now))
  expect(progress).toMatchObject({ day, plannedDays: 28, daysToGo })
  expect(formatDate(progress.end)).toBe('Dec 11, 2026')
})

test.each([
  [null, ''], [0, ''], [6, ''], [7, ''],
  [7.01, ' At this traffic, a clear answer needs about 8 more days.'],
  [45, ' At this traffic, a clear answer needs about 45 more days.'],
  [90, ' At this traffic, a clear answer needs about 90 more days.'],
] as const)('a %s-day estimate only adds guidance when it exceeds the time left', (daysRemaining, extra) => {
  const snapshot = fixture('T4')
  snapshot.power.daysRemaining = daysRemaining
  const progress = roundProgress(startedAt, 28, Date.parse('2026-12-05T00:45:00Z'))
  const planLine = runningPlanLine(snapshot, progress, formatDate)
  expect(planLine).toBe(planned + extra)
  expect(powerLine({ snapshot, phaseKind: 'test', status: 'running' }, planLine)).toBe(planLine)
})

test('inconclusive legacy snapshots use the current plan and historical results only show the finding', () => {
  const snapshot = legacyFixture('T9')
  snapshot.verdict.headline = 'No clear winner yet. Keep running about 45 days.'
  const card = { snapshot, isDecidedTestRound: false, winnerLabel: '' }
  expect(verdictCard({ ...card, keepRunningAction: planned })).toHaveProperty('headline', `No clear winner yet. ${planned}`)
  expect(verdictCard({ ...card, keepRunningAction: null })).toHaveProperty('headline', 'No clear winner yet.')
  expect(runningPlanLine(snapshot, roundProgress(undefined, 28, Date.now()), formatDate)).toBe(RESULTS_COPY.plannedEnd)
})

test.each(['T4', 'T9'])('a test past the plan gives the end in the past tense for %s and can still estimate time', name => {
  const snapshot = fixture(name)
  snapshot.power.daysRemaining = 1
  const progress = roundProgress(startedAt, 28, Date.parse('2026-12-20T00:30:00Z'))
  expect(runningPlanLine(snapshot, progress, formatDate))
    .toBe('The planned end was Dec 11, 2026. At this traffic, a clear answer needs about 1 more day.')
})

test('infeasible verdicts keep their own action in place of the plan', () => {
  const snapshot = fixture('T9-infeasible')
  expect(verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: '', keepRunningAction: planned }))
    .toHaveProperty('headline', snapshot.verdict.headline)
})

test('collecting power uses the server infeasible flag even without a days estimate', () => {
  const snapshot = fixture('T4')
  snapshot.power = { ...fixture('T9-infeasible').power, daysRemaining: null }
  expect(powerLine({ snapshot, phaseKind: 'test', status: 'running' }, planned)).toBe(RESULTS_COPY.infeasible)
})
test.each(Object.keys(fixtures))('%s only renders lines appropriate to its verdict and round', name => {
  const snapshot = fixture(name)
  const input = { snapshot, phaseKind: snapshot.phaseKind, status: name === 'T4-stopped' ? 'stopped' as const : snapshot.phaseKind === 'rollout' ? 'decided' as const : 'running' as const }
  expect(powerLine(input, planned) !== null).toBe(name === 'T4')
  expect(collectingLine(input) !== null).toBe(name === 'R2')
})
test.each(['draft', 'stopped', 'decided', 'archived'] as const)('collecting test power is absent when %s', status => {
  const snapshot = fixture('T4')
  expect(powerLine({ snapshot, phaseKind: 'test', status }, planned)).toBeNull()
})
test('a decided test round never offers power or collecting; a decided rollout can still collect', () => {
  const snapshot = fixture('T4')
  expect(collectingLine({ snapshot, phaseKind: 'test', status: 'decided' })).toBeNull()
  const rollout = fixture('R2')
  expect(collectingLine({ snapshot: rollout, phaseKind: 'rollout', status: 'decided' }, { minExposuresPerArm: 1000 }))
    .toBe('360 of 1,000 people, 144 of 150 conversions')
  expect(powerLine({ snapshot, phaseKind: 'rollout', status: 'running' }, planned)).toBeNull()
})
test.each(['R1', 'R2', 'R3'])('%s rollout is winner vs holdout with a shipping label and no Decide wording', name => {
  const snapshot = fixture(name)
  const phase = phaseFor(snapshot)
  expect(armRows({ snapshot, phase, metricId: 'registrations' }).map(row => row.key)).toEqual(['variantA', 'holdout'])
  expect(rolloutLine(snapshot, phase, [phase], { winnerArm: 'variantA' })).toBe('Since shipping Shorter form')
  expect(rolloutLine({ ...snapshot, winnerArm: 'holdout' }, phase, [phase], { winnerArm: 'variantA' })).toBe('Since shipping Unchanged form')
  expect(JSON.stringify(verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: '' }))).not.toMatch(/\bDecide\b/)
})
test('only the newest legacy rollout borrows the current decision winner, regardless of phase list order', () => {
  const snapshot = legacyFixture('R3')
  const older = phaseFor(snapshot)
  const newer = { ...older, phase: older.phase + 2 }
  const testPhase = { ...phaseFor(fixture('T7')), phase: newer.phase + 1 }
  const phases = [newer, testPhase, older]
  const unnamed = snapshot
  expect(rolloutLine(unnamed, older, phases, { winnerArm: 'variantB' })).toBe('Since shipping the winner')
  expect(rolloutLine({ ...unnamed, phase: newer.phase }, newer, phases, { winnerArm: 'variantA' })).toBe('Since shipping Shorter form')
  expect(rolloutLine({ ...snapshot, winnerArm: 'variantA' }, older, phases, { winnerArm: 'variantB' })).toBe('Since shipping Shorter form')
  expect(rolloutLine(unnamed, older, [])).toBe('Since shipping the winner')
  expect(rolloutLine(fixture('T7'), testPhase, phases)).toBeNull()
})
test('a shipped Original carries its rollout comparison against holdout', () => {
  const snapshot = fixture('R3')
  const phase = phaseFor(snapshot)
  phase.arms[0] = { key: 'control', kind: 'control', label: 'Original form' }
  snapshot.metrics[0]!.comparisons[0]!.arm = 'control'
  const row = armRows({ snapshot, phase, metricId: 'registrations' })[0]!
  expect(row).not.toHaveProperty('baseline')
  expect(row.comparison).toBeDefined()
})

test('capped cells always show the stored mean, uncapped total, zero count and frozen cap', () => {
  const snapshot = revenueSnapshot()
  const metric = snapshot.metrics[0]!
  const arm = metric.perArm[0]!
  arm.capped!.resolvedCap = 999 // The phase's frozen params are the display source.
  expect(cappedCell({ metric, arm, caps: snapshot.params.caps })).toEqual({ statistic: '$12.50', totalLine: 'Total $12,345.00 (not capped)', cappedLine: '0 capped at $100.00' })
  arm.capped!.cappedCount = 17
  expect(cappedCell({ metric, arm, caps: snapshot.params.caps }).cappedLine).toBe('17 capped at $100.00')
  const count = { ...metric, kind: 'count' as const }
  expect(cappedCell({ metric: count, arm, caps: snapshot.params.caps })).toEqual({ statistic: '12.5' })
})
test('uncapped notice reads null from frozen params or the pre-snapshot round', () => {
  const snapshot = revenueSnapshot()
  const metric = snapshot.metrics[0]!
  const arm = metric.perArm[0]!
  delete arm.capped
  snapshot.params.caps.gifts!.resolvedCap = null
  expect(cappedCell({ metric, arm, caps: snapshot.params.caps })).toEqual({ statistic: '$12.50', notice: RESULTS_COPY.noCap })
  expect(cappedCell({ metric: { ...metric, capNotice: 'no-history' } })).toEqual({ statistic: '—', notice: RESULTS_COPY.noCap })
})
test('data quality keeps all diagnostics separate with a next step and traffic shares', () => {
  const snapshot = fixture('T4')
  snapshot.srm.flagged = true
  snapshot.exposures.excludedMultiArm = 8
  snapshot.exposures.multiArmShare = 0.01
  snapshot.exposures.armMismatch = 3
  snapshot.exposures.identityConflictShare = 0.02
  snapshot.metrics[0]!.unavailable = 'Source timed out'
  const items = dataQuality(snapshot, { phase: phaseFor(snapshot), minExposuresPerArm: 1000, inLayer: true, layerSlices: [1, 2], allocation: 50 })
  expect(items.map(item => item.id)).toEqual(['srm', 'multi-group', 'mismatch', 'identity', 'too-few', 'layer', 'metric-registrations'])
  expect(items.every(item => item.nextStep.length > 0)).toBe(true)
  expect(items[0]!.shares).toContain('Original form: expected 48.0%, observed 48.7%')
  expect(items.find(item => item.id === 'mismatch')).toMatchObject({ message: RESULTS_COPY.mismatch, detail: '3 ignored.' })
  expect(items.find(item => item.id === 'multi-group')?.detail).toBe('8 excluded (1.0%).')
  expect(items.find(item => item.id === 'identity')?.detail).toBe('2.0% with identity conflicts.')
})
test('layer notice needs layer membership and a shortfall; holdout does not trigger low exposure notice', () => {
  const snapshot = fixture('T7')
  expect(dataQuality(snapshot, { minExposuresPerArm: 1000, inLayer: false, layerSlices: 0, allocation: 50 })).toEqual([])
  expect(dataQuality(snapshot, { inLayer: true, layerSlices: 50, allocation: 50 })).toEqual([])
  expect(dataQuality(snapshot, { inLayer: true, layerSlices: 49, allocation: 50 }).map(item => item.id)).toEqual(['layer'])
})
test('rapid browser activity appears as a data quality warning', () => {
  const snapshot = fixture('T7')
  snapshot.health = [{ code: 'rapid-browser-events' }]
  expect(dataQuality(snapshot)).toEqual([{
    id: 'rapid-browser-events',
    message: RESULTS_COPY.rapidBrowserEvents,
    nextStep: RESULTS_COPY.rapidBrowserEventsNext,
  }])
  expect(verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: '' }))
    .toHaveProperty('headline', snapshot.verdict.headline)
})
test('SRM shares use only the expected groups, excluding other exposure counts and totals', () => {
  const snapshot = fixture('T2')
  snapshot.srm.expected = { control: 0.5, variantA: 0.5 }
  snapshot.exposures.perArm = { control: 60, variantA: 40, holdout: 100 }
  snapshot.exposures.total = 250
  expect(dataQuality(snapshot, { phase: phaseFor(snapshot) }).find(item => item.id === 'srm')?.shares).toEqual([
    'Original form: expected 50.0%, observed 60.0%', 'Shorter form: expected 50.0%, observed 40.0%',
  ])
})
test.each(Object.keys(fixtures))('%s too-few diagnostic follows the frozen verdict without a threshold', name => {
  const snapshot = fixture(name)
  expect(dataQuality(snapshot).some(item => item.id === 'too-few')).toBe(['collecting', 'rollout-collecting'].includes(snapshot.verdict.code))
})
test('an unavailable metric with an empty error still has a diagnostic and next step', () => {
  const snapshot = fixture('T1')
  snapshot.metrics[0]!.unavailable = ''
  expect(dataQuality(snapshot)).toContainEqual({ id: 'metric-registrations', message: `Registrations ${RESULTS_COPY.unavailable['source-failed']}`, nextStep: RESULTS_COPY.unavailableNext })
})


test.each([...Object.keys(RESULTS_COPY.unavailable), 'secret-value row data', '', 'toString', '__proto__'])('metric reason %s renders only authored copy', reason => {
  const snapshot = fixture('T1')
  snapshot.metrics[0]!.unavailable = reason
  const message = dataQuality(snapshot).find(item => item.id === 'metric-registrations')!.message
  const code = Object.hasOwn(RESULTS_COPY.unavailable, reason) ? reason as keyof typeof RESULTS_COPY.unavailable : 'source-failed'
  expect(message).toBe(`Registrations ${RESULTS_COPY.unavailable[code]}`)
  expect(message).not.toContain('secret-value')
})

test('page health reuses data quality rendering with needs-attention and recovery copy', () => {
  const snapshot = makeSnapshot()
  snapshot.health = [{ code: 'version-page-unavailable', path: '/version' }, { code: 'version-page-unchecked', path: '/other' }]
  expect(dataQuality(snapshot)).toEqual(expect.arrayContaining([
    { id: 'version-page-unavailable:/version', message: 'Needs attention', nextStep: "/version isn't published, so visitors assigned to it see an error. Republish it, or stop the test." },
    { id: 'version-page-unchecked:/other', message: 'Needs attention', nextStep: "Couldn't check whether /other is published. Check that it is still published, or stop the test." },
  ]))
})

test('decided page health names the available discard action', () => {
  const snapshot = makeSnapshot({ health: [{ code: 'version-page-unavailable', path: '/page' }, { code: 'version-page-unchecked', path: '/other' }] })
  expect(dataQuality(snapshot, { status: 'decided' })[0]?.nextStep).toContain('discard the winner.')
  expect(dataQuality(snapshot, { status: 'decided' }).find(item => item.id === 'version-page-unchecked:/other')?.nextStep)
    .toBe("Couldn't check whether /other is published. Check that it is still published, or discard the winner.")
})


test('unchecked placement health uses the readiness warning and keeps placement rows distinct', () => {
  const snapshot = makeSnapshot({ health: [
    { code: 'placement-unchecked', detail: { collection: 'pages', id: 7, path: '/page' } },
    { code: 'placement-unchecked', detail: { collection: 'pages', id: 8 } },
  ] })
  const rows = dataQuality(snapshot).filter(row => row.id.startsWith('placement-unchecked:'))
  expect(rows.map(row => row.message)).toEqual([
    "/page couldn't be checked, so the test can't confirm every version shows the same goals. Check that you can open it.",
    "This page couldn't be checked, so the test can't confirm every version shows the same goals. Check that you can open it.",
  ])
  expect(rows.map(row => row.nextStep)).toEqual(['Open /page', 'Open the page'])
  expect(new Set(rows.map(row => row.id)).size).toBe(2)
}, 5_000) // Measured <1 ms locally; cap exceeds 3×.
