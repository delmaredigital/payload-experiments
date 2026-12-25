// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { DataTable as ArmTable } from '../../../src/testSurface/results/DataTable.js'
import { CappedCell } from '../../../src/testSurface/results/CappedCell.js'
import { DataQualityPanel } from '../../../src/testSurface/results/DataQualityPanel.js'
import { VerdictHero as VerdictCard } from '../../../src/testSurface/results/VerdictHero.js'
import { armRows, cappedCell, collectingLine, dataQuality, powerLine, qualityNotes, rolloutLine, verdictCard } from '../../../src/testSurface/results/results.model.js'
import { RESULTS_COPY } from '../../../src/testSurface/copy/results.js'
import { METRICS_COPY } from '../../../src/testSurface/copy/metrics.js'
import { fixture, fixtures, phaseFor, revenueSnapshot } from './fixtures.js'

afterEach(cleanup)

test.each(['T4', 'T4-stopped'])('%s verdict card omits the old duplicate counts', name => {
  const snapshot = fixture(name)
  const collecting = collectingLine({ snapshot, phaseKind: 'test', status: name === 'T4' ? 'running' : 'stopped' })
  const { container } = render(<VerdictCard model={verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: '' })} collecting={collecting} />)
  expect(screen.getByText(snapshot.verdict.detail)).toBeTruthy()
  expect(container.querySelector('.xp-collecting')).toBeNull()
  expect(container.textContent).not.toContain('360 of 1,000 people, 37 of 150 conversions')
})

test.each(Object.keys(fixtures))('%s verdict card renders the model headline and lines', name => {
  const snapshot = fixture(name)
  const model = verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: 'Shorter form' })
  const phase = phaseFor(snapshot)
  const input = { snapshot, phaseKind: snapshot.phaseKind, status: name === 'T4-stopped' ? 'stopped' as const : snapshot.phaseKind === 'rollout' ? 'decided' as const : 'running' as const }
  const power = powerLine(input, RESULTS_COPY.plannedEnd)
  const collecting = collectingLine(input)
  const { container } = render(<VerdictCard model={model} power={power} collecting={collecting} sinceShipping={rolloutLine(snapshot, phase, [phase], { winnerArm: 'variantA' })} />)
  if ('title' in model) throw new Error('Expected a live verdict')
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(model.headline)
  if (model.detail) expect(screen.getByText(model.detail)).toBeTruthy()
  if (snapshot.verdict.guardrailLine) expect(screen.getByText(snapshot.verdict.guardrailLine)).toBeTruthy()
  expect(container.querySelector('.xp-power')?.textContent ?? null).toBe(power)
  expect(container.querySelector('.xp-collecting')?.textContent ?? null).toBe(collecting)
  expect(container.querySelector('.xp-results-chips')).toBeNull()
})
test.each(['T3', 'T5', 'T6', 'T8', 'T9'])('decided %s card renders finding without action', name => {
  const snapshot = fixture(name)
  const { container } = render(<VerdictCard model={verdictCard({ snapshot: fixture('R3'), decisionSnapshot: snapshot, isDecidedTestRound: true, winnerLabel: 'Shorter form' })} power={RESULTS_COPY.plannedEnd} collecting="360 of 1,000 people, 37 of 150 conversions" />)
  expect(screen.getByRole('heading').textContent).toBe('Decided: Shorter form')
  expect(screen.getByText(snapshot.verdict.finding)).toBeTruthy()
  if (snapshot.verdict.action) expect(container.textContent).not.toContain(snapshot.verdict.action)
  expect(container.querySelector('.xp-power')).toBeNull()
  expect(container.querySelector('.xp-collecting')).toBeNull()
  expect(container.textContent).not.toContain(RESULTS_COPY.plannedEnd)
  expect(container.textContent).not.toContain('360 of 1,000 people')
})
test('no guardrails means no invented guardrail line', () => {
  const snapshot = fixture('T7')
  expect(snapshot.verdict.guardrailLine).toBe('No harm detected so far')
  snapshot.guardrails = []
  delete snapshot.verdict.guardrailLine
  const { container } = render(<VerdictCard model={verdictCard({ snapshot, isDecidedTestRound: false, winnerLabel: '' })} />)
  expect(container.querySelector('.xp-guardrails')).toBeNull()
  expect(container.textContent).not.toContain('No harm detected')
})
test.each(['T7', 'T7-adjusted', 'T7-bayesian', 'R3'])('%s table is captioned with column and row header scopes and model values', name => {
  const snapshot = fixture(name)
  const phase = phaseFor(snapshot)
  phase.arms.reverse()
  const rows = armRows({ snapshot, phase, metricId: 'registrations' })
  render(<ArmTable rows={rows} caption="Registrations" method={snapshot.method} metricKind="binomial" primary />)
  const table = screen.getByRole('table', { name: 'Registrations' })
  const showChance = name === 'T7-bayesian'
  for (const header of within(table).getAllByRole('columnheader')) expect(header.getAttribute('scope')).toBe('col')
  for (const header of within(table).getAllByRole('rowheader')) expect(header.getAttribute('scope')).toBe('row')
  expect(within(table).getAllByRole('rowheader').map(header => header.textContent)).toEqual(rows.map(row => row.label + (row.key === 'holdout' ? row.baseline : '')))
  for (const row of rows) {
    const tr = screen.getByRole('rowheader', { name: row.key === 'holdout' ? `${row.label} ${row.baseline}` : row.label }).parentElement!
    const comparison = row.comparison
    const cells = [row.n, row.value, row.rate, row.baseline ? '—' : row.lift ?? '—',
      row.baseline ? '—' : comparison?.method === 'sequential' ? comparison.adjustedCI ?? comparison.ci : comparison?.ci ?? '—']
    if (showChance) cells.push(row.baseline ? '—' : row.chanceToWin ?? '—')
    expect(within(tr).getAllByRole('cell').map(cell => cell.textContent)).toEqual(cells)
  }
  expect(screen.getByRole('columnheader', { name: 'Rate' })).toBeTruthy()
  expect(screen.getByRole('columnheader', { name: 'Change' })).toBeTruthy()
  expect(screen.queryByRole('columnheader', { name: 'Lift' })).toBeNull()
  expect(Boolean(screen.queryByRole('columnheader', { name: 'Chance to win' }))).toBe(showChance)
  expect(screen.queryByRole('columnheader', { name: 'Mean' })).toBeNull()
})
test('sequential confidence intervals use stored adjusted bounds when present', () => {
  const snapshot = fixture('T7-adjusted')
  const rows = armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })
  const { rerender } = render(<ArmTable rows={rows} caption="Registrations" method="sequential" metricKind="binomial" primary />)
  const ciCell = () => within(screen.getByRole('rowheader', { name: 'Shorter form' }).parentElement!).getAllByRole('cell')[4]!.textContent
  const comparison = rows.find(row => row.key === 'variantA')!.comparison!
  if (comparison.method !== 'sequential') throw new Error('Expected sequential fixture')
  expect(ciCell()).toBe(comparison.adjustedCI)
  delete comparison.adjustedCI
  rerender(<ArmTable rows={rows} caption="Registrations" method="sequential" metricKind="binomial" primary />)
  expect(ciCell()).toBe(comparison.ci)
})
test('capped cell renders every model line including zero; table uses it for revenue', () => {
  const snapshot = revenueSnapshot()
  const metric = snapshot.metrics[0]!
  const model = cappedCell({ metric, arm: metric.perArm[0], caps: snapshot.params.caps })
  const { unmount } = render(<CappedCell model={model} />)
  expect(screen.getByText('$12.50')).toBeTruthy()
  expect(screen.getByText('Total $12,345.00 (not capped)')).toBeTruthy()
  expect(screen.getByText('0 capped at $100.00')).toBeTruthy()
  unmount()
  render(<ArmTable rows={armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'gifts' })} caption="Gifts" method="sequential" metricKind="revenue" />)
  expect(screen.getAllByText('0 capped at $100.00')).toHaveLength(snapshot.metrics[0]!.perArm.length)
})
test('no-history cell renders the verbatim notice before the first snapshot', () => {
  render(<CappedCell model={cappedCell({ metric: { metricId: 'gifts', kind: 'revenue', capNotice: 'no-history' } })} />)
  expect(screen.getByText(RESULTS_COPY.noCap)).toBeTruthy()
})
test('quality panel renders each model item, its details, shares, and next step', () => {
  const snapshot = fixture('T2')
  snapshot.exposures.armMismatch = 5
  const items = dataQuality(snapshot, { phase: phaseFor(snapshot), inLayer: true, layerSlices: 10, allocation: 50 })
  render(<DataQualityPanel items={items} />)
  expect(screen.getByRole('region', { name: 'Data quality' })).toBeTruthy()
  for (const item of items) {
    expect(screen.getByText(item.message)).toBeTruthy()
    expect(screen.getByText(item.nextStep)).toBeTruthy()
    if (item.detail) expect(screen.getByText(item.detail)).toBeTruthy()
    for (const share of item.shares ?? []) expect(screen.getByText(share)).toBeTruthy()
  }
})
test('empty quality panel is collapsed with a plain OK, not a badge', () => {
  const { container } = render(<DataQualityPanel items={[]} />)
  expect(container.querySelector('details')?.open).toBe(false)
  expect(screen.getByText('OK').classList.contains('xp-quality-chip')).toBe(false)
  expect(container.querySelector('.xp-quality-chip')).toBeNull()
})
test('quality panel badges Watch and Problem only', () => {
  const snapshot = fixture('T2')
  const { container } = render(<DataQualityPanel problem items={dataQuality(snapshot, { phase: phaseFor(snapshot) })} />)
  expect(container.querySelector('summary .xp-quality-chip--problem')?.textContent).toBe('Problem')
})
test('quality notes are plain rows that neither badge nor open the panel', () => {
  const notes = qualityNotes({ method: 'sequential', clickGoal: true })
  expect(notes).toEqual([METRICS_COPY.clickPrimary, RESULTS_COPY.methodNotes.sequential])
  expect(qualityNotes({ browserWritable: true })).toEqual([RESULTS_COPY.browserBots])
  expect(qualityNotes({})).toEqual([])
  const { container } = render(<DataQualityPanel items={[]} notes={notes} />)
  expect(container.querySelector('details')?.open).toBe(false)
  for (const note of notes) expect(screen.getByText(note)).toBeTruthy()
  expect(container.querySelector('.xp-quality-chip')).toBeNull()
})
test('on a phone the change column follows the version name', () => {
  const original = window.matchMedia
  window.matchMedia = ((query: string) => ({ matches: query === '(max-width: 720px)', media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
  try {
    const snapshot = fixture('T7')
    render(<ArmTable rows={armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })} caption="Registrations" method="sequential" metricKind="binomial" primary />)
    expect(screen.getAllByRole('columnheader').map(el => el.textContent)).toEqual(['Group', 'Change', 'People', 'Conversions', 'Rate', 'Likely range'])
    const row = screen.getByRole('rowheader', { name: 'Shorter form' }).parentElement!
    expect(within(row).getAllByRole('cell')[0]!.textContent).toBe(armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' }).find(item => item.key === 'variantA')!.lift)
  } finally { window.matchMedia = original }
})

test.each([
  ['T7', 'Measured, not compared'],
  ['R3', 'Holdout · baseline'],
])('%s table explains the holdout under its label', (name, explanation) => {
  const snapshot = fixture(name)
  render(<ArmTable rows={armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })} caption="Registrations" method={snapshot.method} metricKind="binomial" primary />)
  const holdout = screen.getByRole('rowheader', { name: `Unchanged form ${explanation}` })
  expect(within(holdout).getByText(explanation).classList.contains('muted')).toBe(true)
})
test.each([true, false])('table enforces primary-only lead emphasis (primary: %s)', primary => {
  const snapshot = fixture('T7')
  const { container } = render(<ArmTable rows={armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })} caption="Registrations" method={snapshot.method} metricKind="binomial" primary={primary} leader="variantA" />)
  expect(container.querySelectorAll('.is-lead')).toHaveLength(primary ? 1 : 0)
})

function emptyRound(name: string, emptyKey: string) {
  const snapshot = fixture(name)
  const metric = snapshot.metrics[0]!
  const arm = metric.perArm.find(item => item.arm === emptyKey)!
  Object.assign(arm, { n: 0, converters: 0, mean: 0 })
  snapshot.exposures.perArm[emptyKey] = 0
  return { snapshot, phase: phaseFor(snapshot) }
}
test('a group nobody has seen shows a muted "—" for its rate and change, never 0.0%', () => {
  const { snapshot, phase } = emptyRound('T7', 'variantA')
  const rows = armRows({ snapshot, phase, metricId: 'registrations' })
  const variant = rows.find(row => row.key === 'variantA')!
  expect(variant).toMatchObject({ n: '0', value: '0', rate: '—' })
  expect(variant).not.toHaveProperty('lift')
  expect(variant).not.toHaveProperty('comparison')
  render(<ArmTable rows={rows} caption="Registrations" method="sequential" metricKind="binomial" primary />)
  const cells = within(screen.getByRole('rowheader', { name: 'Shorter form' }).parentElement!).getAllByRole('cell')
  expect(cells.map(cell => cell.textContent)).toEqual(['0', '0', '—', '—', '—'])
  for (const cell of cells.slice(2)) expect(cell.classList.contains('muted')).toBe(true)
  for (const cell of cells.slice(0, 2)) expect(cell.classList.contains('muted')).toBe(false)
})
test('a variant compared with an Original nobody has seen shows no change yet', () => {
  const { snapshot, phase } = emptyRound('T7', 'control')
  const variant = armRows({ snapshot, phase, metricId: 'registrations' }).find(row => row.key === 'variantA')!
  expect(variant.rate).not.toBe('—')
  expect(variant).not.toHaveProperty('lift')
  expect(variant).not.toHaveProperty('comparison')
  expect(armRows({ snapshot, phase, metricId: 'registrations' }).find(row => row.key === 'control')!.rate).toBe('—')
})
test('every empty cell in every row has the same muted style', () => {
  const snapshot = fixture('T7')
  const rows = armRows({ snapshot, phase: phaseFor(snapshot), metricId: 'registrations' })
  const variant = rows.find(row => row.key === 'variantA')!
  delete variant.comparison
  render(<ArmTable rows={rows} caption="Registrations" method="sequential" metricKind="binomial" primary />)
  const dashes = screen.getAllByRole('cell').filter(cell => cell.textContent === '—')
  expect(dashes.length).toBeGreaterThanOrEqual(3)
  for (const cell of dashes) expect(cell.className).toBe('num muted')
  for (const cell of screen.getAllByRole('cell').filter(cell => cell.textContent !== '—')) expect(cell.classList.contains('muted')).toBe(false)
})
test('a revenue group nobody has seen shows a plain muted "—" in place of the capped cell', () => {
  const snapshot = revenueSnapshot()
  const metric = snapshot.metrics[0]!
  const key = metric.perArm.find(arm => arm.arm !== 'control')!.arm
  Object.assign(metric.perArm.find(arm => arm.arm === key)!, { n: 0, mean: 0 })
  delete metric.perArm.find(arm => arm.arm === key)!.capped
  snapshot.exposures.perArm[key] = 0
  const phase = phaseFor(snapshot)
  const rows = armRows({ snapshot, phase, metricId: metric.metricId })
  render(<ArmTable rows={rows} caption="Revenue" method="sequential" metricKind="revenue" primary />)
  const label = phase.arms.find(arm => arm.key === key)!.label
  const cells = within(screen.getByRole('rowheader', { name: label }).parentElement!).getAllByRole('cell')
  expect(cells[1]!.textContent).toBe('—')
  expect(cells[1]!.classList.contains('muted')).toBe(true)
})

test('quality rows repeat a badge only when several need attention', () => {
  const one = [{ id: 'mismatch', message: 'Mismatch', nextStep: '' }]
  const { container, rerender } = render(<DataQualityPanel items={one} />)
  expect(container.querySelectorAll('.xp-quality-chip')).toHaveLength(1)
  expect(container.querySelector('summary .xp-quality-chip')?.textContent).toBe('Watch')
  expect(container.querySelector('.xp-quality-row')?.classList.contains('xp-quality-row--plain')).toBe(true)
  rerender(<DataQualityPanel items={[...one, { id: 'srm', message: 'Split', nextStep: '' }, { id: 'too-few', message: 'Few', nextStep: '', quality: 'ok' }]} />)
  expect([...container.querySelectorAll('.xp-quality-row .xp-quality-chip')].map(chip => chip.textContent)).toEqual(['Watch', 'Problem'])
  expect(container.querySelector('summary .xp-quality-chip')?.textContent).toBe('Problem')
})
test('an item marked normal neither badges nor opens the panel', () => {
  const { container } = render(<DataQualityPanel items={[{ id: 'too-few', message: 'Few', nextStep: 'Keep going', quality: 'ok' }]} />)
  expect(container.querySelector('details')?.open).toBe(false)
  expect(container.querySelector('.xp-quality-chip')).toBeNull()
  expect(screen.getByText('OK').classList.contains('xp-results-quality-ok')).toBe(true)
})
test('ended rounds word the method note and too-few item in the past, with no next step', () => {
  expect(qualityNotes({ method: 'sequential', ended: true })).toEqual([RESULTS_COPY.methodNotesEnded.sequential])
  expect(qualityNotes({ method: 'sequential' })).toEqual([RESULTS_COPY.methodNotes.sequential])
  const snapshot = fixture('T4')
  expect(dataQuality(snapshot, { ended: true }).find(item => item.id === 'too-few')).toEqual({ id: 'too-few', message: RESULTS_COPY.tooFewEnded, nextStep: '' })
  expect(dataQuality(snapshot).find(item => item.id === 'too-few')).toEqual({ id: 'too-few', message: RESULTS_COPY.tooFew, nextStep: RESULTS_COPY.tooFewNext, quality: 'ok' })
})
