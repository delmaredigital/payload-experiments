// @vitest-environment jsdom
import '../../../_helpers/popover.js'
import { changeField, openSelect } from '../../../_helpers/select.js'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { ReaderResultsShell } from '../../../../src/admin/surface/results/ResultsHeader.js'
import { ResultsBody } from '../../../../src/testSurface/surface/results/ResultsBody.js'
import * as resultsHook from '../../../../src/testSurface/surface/results/useResults.js'
import { reloadPage } from '../../../../src/testSurface/reload.js'
import type { SurfaceProps } from '../../../../src/testSurface/surface/contracts.js'
import { fixture, phaseFor, revenueSnapshot } from '../../results/fixtures.js'
import type { ResultsResponse } from '../../../../src/types/endpoints.js'
import { RESULTS_COPY } from '../../../../src/testSurface/copy/results.js'
import { METRICS_COPY } from '../../../../src/testSurface/copy/metrics.js'
vi.mock('../../../../src/testSurface/reload.js', () => ({ reloadPage: vi.fn() }))
const surface: SurfaceProps = { adminRoute: '/admin', apiRoute: '/api', canManage: true, canReadResults: true, isAdmin: false, flagPoints: [], attributeKeys: {}, metricSources: [] }
const snapshot = fixture('T7')
const phase = phaseFor(snapshot)
/** T7 as the page words it from its stored numbers. */
const headline = 'Shorter form is winning: Registrations 12% higher (likely between 1% and 23%).'
const response: ResultsResponse = { experiment: { name: 'Signup form', kind: 'flag', status: 'running' }, phases: [phase], snapshot, series: ['2026-10-29', '2026-10-30'].map(computedAt => ({ computedAt, metricId: 'registrations', arm: 'variantA', lift: 0.1, ci: [0, 0.2] })) }
const doc = { status: 'running', arms: phase.arms.map(arm => ({ ...arm, label: `Current ${arm.key}` })), analysis: { plannedDurationDays: 28 } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
function setup(data: ResultsResponse = response, saved = doc) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return json({ snapshotId: 'updated' })
    if (url.includes('/xp-experiments/')) return json(saved)
    if (url.endsWith('/preflight')) return json({ placements: [{ collection: 'pages', id: 'page', title: 'Landing page', url: '/preview' }] })
    if (url.includes('preview-token')) return json({ token: 'preview-token' })
    return json(data)
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks() })

// Run before other embedded renders because React deduplicates key warnings.
test('embedded results render the Decide action without a React key warning', async () => {
  setup()
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  render(<ResultsBody id={1} surface={surface} />)
  expect(await screen.findByRole('button', { name: 'Decide' })).toBeTruthy()
  const keyWarnings = consoleError.mock.calls.filter(args => args.some(arg => typeof arg === 'string' && arg.includes('unique "key"')))
  expect(keyWarnings).toEqual([])
})

test('the first load is one stage: the loading frame and skeleton, then the page header and results together', async () => {
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  let finish!: () => void
  const gate = new Promise<void>(resolve => { finish = resolve })
  fetcher.mockImplementation(async (url, init) => { if (url.includes('/results')) await gate; return original(url, init) })
  const renderPage = vi.fn(({ children }: { children: import('react').ReactNode }) => <div data-testid="page">{children}</div>)
  const { container } = render(<ResultsBody id={1} surface={surface} renderPage={renderPage}
    renderLoading={skeleton => <div data-testid="loading-frame">{skeleton}</div>} />)
  expect(renderPage).not.toHaveBeenCalled()
  const status = within(screen.getByTestId('loading-frame')).getByRole('status')
  expect(status.textContent).toBe('Loading results…')
  expect(status.className).toBe('xp-ui-sr-only')
  const skeleton = container.querySelector('[data-skeleton] > .xp-results')!
  expect(skeleton.querySelector('.xp-verdict-hero .xp-verdict-meta')).not.toBeNull()
  expect(skeleton.querySelectorAll('.xp-data-table-wrap > .xp-ui-skeleton-row')).toHaveLength(3)
  await act(async () => finish())
  await screen.findByRole('heading', { name: headline })
  expect(screen.queryByTestId('loading-frame')).toBeNull()
  expect(screen.getByTestId('page')).toBeTruthy()
  expect(container.querySelector('[data-skeleton]')).toBeNull()
  expect(screen.queryByRole('status', { name: 'Loading results…' })).toBeNull()
})

test('embedded results load behind the same skeleton, with no visible loading words', async () => {
  setup()
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  expect(container.querySelector('[data-skeleton] .xp-verdict-hero')).not.toBeNull()
  expect(screen.getByText('Loading results…').className).toBe('xp-ui-sr-only')
  await screen.findByRole('heading', { name: headline })
  expect(container.querySelector('[data-skeleton]')).toBeNull()
})

test('a missing selected round shows round-picker copy and keeps the picker available', async () => {
  const newer = { ...snapshot, phase: 2 }
  const fetcher = setup({ phases: [phase, phaseFor(newer)], snapshot: newer })
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.includes('phase=1')
    ? Promise.resolve(json({ errors: [{ code: 'not-found', message: 'Round not found' }] }, 404))
    : original(url, init))
  render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('heading', { name: headline })
  changeField(screen.getByRole('combobox', { name: 'Round' }), { target: { value: '1' } })
  expect((await screen.findByRole('alert')).textContent).toBe('That round no longer exists. Choose another round.')
  expect(fetcher.mock.calls.some(([url]) => url === '/api/xp/experiments/1/results?phase=1&series=1')).toBe(true)
  expect(screen.getByRole('combobox', { name: 'Round' })).toBeTruthy()
  expect(screen.queryByText('Round not found')).toBeNull()
})

test.each(['running', 'stopped'])('collecting results show the stored detail without duplicate counts when %s', async status => {
  const collecting = fixture(status === 'running' ? 'T4' : 'T4-stopped')
  setup({ experiment: response.experiment, phases: [phaseFor(collecting)], snapshot: collecting }, { ...doc, status })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  expect(await screen.findByText(collecting.verdict.detail)).toBeTruthy()
  expect(container.querySelector('.xp-collecting')).toBeNull()
  expect(container.textContent).not.toContain('360 of 1,000 people, 37 of 150 conversions')
})
test('composes the winner verdict once with tables, chart, data quality, round and previews', async () => {
  setup({ ...response, snapshot: { ...snapshot, exposures: { ...snapshot.exposures, armMismatch: 1 } } })
  const { container } = render(<ResultsBody id="xp/one" surface={surface} />)
  await screen.findByRole('heading', { name: headline })
  expect(screen.queryByText('Shorter form is most likely to be best.')).toBeNull()
  // The finding line only repeated the headline, so it is gone.
  expect(screen.queryByText('The main outcome improved compared with Original form.')).toBeNull()
  expect(container.querySelector('.xp-results-chips')).toBeNull()
  expect(screen.getByText(/^Updated /)).toBeTruthy()
  expect(screen.getByRole('table', { name: 'Registrations' })).toBeTruthy()
  expect(screen.getByRole('table', { name: 'Completed lessons' })).toBeTruthy()
  expect(screen.getByText('Data quality')).toBeTruthy()
  fireEvent.click(screen.getByText('Likely range over time'))
  expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Registrations')
  expect(screen.getByRole('combobox', { name: 'Round' })).toBeTruthy()
  expect(await screen.findByRole('button', { name: 'Preview Current variantA' })).toBeTruthy()
  expect(container.querySelector('form')).toBeNull()
})

test('pause duration and schedule population appear together in Data quality', async () => {
  setup({ ...response, snapshot: { ...snapshot, health: [
    { code: 'paused-share', pausedDays: 3 },
    { code: 'schedule-population', summary: 'weekends, 9 AM–9 PM ET' },
  ] } })
  render(<ResultsBody id="scheduled-test" surface={surface} />)
  const quality = within(await screen.findByRole('region', { name: 'Data quality' }))
  expect(quality.getByText('This test was paused for 3 days; results describe the days it ran.')).toBeTruthy()
  expect(quality.getByText('Results describe visitors on weekends, 9 AM–9 PM ET.')).toBeTruthy()
})

test('a scheduled round is one plain line with no round picker, and offers Refresh only after go-live', async () => {
  const start = Date.parse('2026-12-18T14:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start - 60_000)
  const fetcher = setup({ ...response, phases: [{ ...phase, startedAt: new Date(start).toISOString(), endedAt: null }], snapshot: null })
  const live = { ...doc, startedAt: new Date(start).toISOString() } as never
  const { container, rerender } = render(<ResultsBody id="future-round" surface={surface} liveDocument={live} />)
  // No skeleton for results that cannot exist yet.
  expect(container.querySelector('[data-skeleton]')).toBeNull()
  expect(screen.getByText(RESULTS_COPY.notStarted)).toBeTruthy()
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes('/results'))).toBe(true))
  await act(async () => {})
  expect(screen.getByText(RESULTS_COPY.notStarted)).toBeTruthy()
  expect(screen.queryByText(/No results yet|within the hour/)).toBeNull()
  expect(screen.queryByRole('combobox', { name: 'Round' })).toBeNull()
  expect(screen.queryByRole('button', { name: RESULTS_COPY.recompute })).toBeNull()
  clock.mockReturnValue(start)
  rerender(<ResultsBody id="future-round" surface={surface} liveDocument={live} />)
  expect(await screen.findByText(/No results yet/)).toBeTruthy()
  expect(screen.queryByText(RESULTS_COPY.notStarted)).toBeNull()
  expect(screen.getByRole('combobox', { name: 'Round' })).toBeTruthy()
  expect(screen.getByRole('button', { name: RESULTS_COPY.recompute })).toBeTruthy()
})
test('without the test document, a scheduled round still settles on the plain line', async () => {
  const start = Date.parse('2026-12-18T14:00:00Z')
  vi.spyOn(Date, 'now').mockReturnValue(start - 60_000)
  setup({ ...response, phases: [{ ...phase, startedAt: new Date(start).toISOString(), endedAt: null }], snapshot: null })
  render(<ResultsBody id="future-round" surface={{ ...surface, canManage: false }} />)
  expect(await screen.findByText(RESULTS_COPY.notStarted)).toBeTruthy()
  expect(screen.queryByRole('combobox', { name: 'Round' })).toBeNull()
})

test.each([
  ['T5', 'Control is better. Decide for Control.', 'Control is best. Keep Control.'],
  ['T6', 'Shorter form is worse than Control, and no version did better. Decide for Control, or start a new round without it.', 'No version beats Control, and Shorter form does worse. Keep Control.'],
])('a running test with a renamed control renders the saved label for %s', async (name, headline, recommendation) => {
  const stored = fixture(name)
  const round = phaseFor(stored)
  round.arms.find(arm => arm.kind === 'control')!.label = 'Control'
  setup({ ...response, phases: [round], snapshot: stored }, { ...doc, arms: round.arms })
  render(<ResultsBody id={1} surface={surface} />)
  const heading = await screen.findByRole('heading', { name: headline })
  expect(screen.queryByText(recommendation)).toBeNull()
  expect(heading.closest('section')!.textContent).not.toContain('Original')
})

test.each([
  ['percentile', 0.99, 'the cutoff for the largest 1% of amounts from the 90 days before the test'],
  ['percentile', 0.95, 'the cutoff for the largest 5% of amounts from the 90 days before the test'],
  ['absolute', 500, '$500.00'],
  ['percentile', 0.873, 'the cutoff for the largest 12.7% of amounts from the 90 days before the test'],
] as const)('revenue help describes the frozen %s cap of %s', async (type, value, threshold) => {
  const stored = revenueSnapshot()
  stored.params.caps.gifts = { type, value, resolvedCap: type === 'absolute' ? value : 100 }
  setup({ ...response, phases: [phaseFor(stored)], snapshot: stored })
  render(<ResultsBody id={1} surface={surface} />)
  expect(await screen.findByText(`Amounts above ${threshold} are limited in the comparison. Totals include the full amounts.`)).toBeTruthy()
})
test.each([true, false])('actions and preflight are gated by manage: %s', async canManage => {
  const fetcher = setup()
  if (!canManage) {
    const original = fetcher.getMockImplementation()!
    fetcher.mockImplementation((url, init) => url.includes('/xp-experiments/') ? Promise.resolve(json({}, 403)) : original(url, init))
  }
  render(<ResultsBody id={1} surface={{ ...surface, canManage }} />)
  await screen.findByRole('heading', { name: headline })
  expect(Boolean(screen.queryByRole('button', { name: 'Refresh results' }))).toBe(canManage)
  expect(Boolean(screen.queryByRole('button', { name: 'Decide' }))).toBe(canManage)
  expect(screen.queryAllByRole('button', { name: /Preview/ }).length > 0).toBe(canManage)
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/preflight'))).toHaveLength(canManage ? 1 : 0)
})
test('Recompute posts once during rapid clicks and refreshes the selected round', async () => {
  const fetcher = setup()
  let finish!: (response: Response) => void
  fetcher.mockImplementation(async (url, init) => {
    if (init?.method === 'POST') return new Promise(resolve => { finish = resolve })
    if (url.includes('/xp-experiments/')) return json(doc)
    if (url.endsWith('/preflight')) return json({ placements: [] })
    return json(response)
  })
  render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('heading', { name: headline })
  const button = screen.getByRole('button', { name: 'Refresh results' })
  act(() => { button.click(); button.click() })
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  await act(async () => { finish(json({ snapshotId: 'updated' })) })
  await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url.includes('phase=1'))).toHaveLength(1))
})
test('Decide opens the shared dialog with newest round labels, posts once, and reloads the page on success', async () => {
  const newest = { ...snapshot, phase: 2 }
  const newestPhase = phaseFor(newest)
  newestPhase.arms.find(arm => arm.key === 'variantA')!.label = 'Newest shorter form'
  const fetcher = setup({ experiment: response.experiment, phases: [phase, newestPhase], snapshot: newest })
  let finish!: (response: Response) => void
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => init?.method === 'POST' ? new Promise(resolve => { finish = resolve }) : original(url, init))
  render(<ResultsBody id={1} surface={surface} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Decide' }))
  const dialog = screen.getByRole('dialog')
  await waitFor(() => expect((within(dialog).getByRole('combobox', { name: 'Winning version' }) as HTMLButtonElement).value).toBe('variantA'))
  openSelect(within(dialog).getByRole('combobox', { name: 'Winning version' }))
  expect(within(dialog).getByRole('option', { name: 'Newest shorter form' })).toBeTruthy()
  expect(within(dialog).queryByRole('option', { name: 'Shorter form' })).toBeNull()
  expect(within(dialog).queryByRole('option', { name: 'Unchanged form' })).toBeNull()
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/results?phase=2'))).toHaveLength(0)
  const button = within(dialog).getByRole('button', { name: 'Decide' })
  act(() => { button.click(); button.click() })
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  const [url, request] = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!
  expect(url).toBe('/api/xp/experiments/1/decide')
  expect(JSON.parse(request!.body as string)).toEqual({ phase: 2, winnerArm: 'variantA' })
  await act(async () => { finish(json({ status: 'decided' })) })
  expect(reloadPage).toHaveBeenCalledTimes(1)
})
test('the shared Decide dialog keeps its selection and note while the body refreshes', async () => {
  const realUseResults = resultsHook.useResults
  let reload!: () => void
  vi.spyOn(resultsHook, 'useResults').mockImplementation((...args) => {
    const results = realUseResults(...args)
    reload = results.reload
    return results
  })
  const fetcher = setup()
  render(<ResultsBody id={1} surface={surface} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Decide' }))
  const dialog = screen.getByRole('dialog')
  const group = within(dialog).getByRole('combobox', { name: 'Winning version' }) as HTMLButtonElement
  await waitFor(() => expect(group.value).toBe('variantA'))
  changeField(group, { target: { value: 'control' } })
  changeField(within(dialog).getByLabelText(/^Decision note/), { target: { value: 'Keep this note' } })
  let finish!: (response: Response) => void
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.includes('phase=1') ? new Promise(resolve => { finish = resolve }) : original(url, init))
  act(() => reload())
  // A reload keeps the shown results in place; the notice is for screen readers, so nothing shifts.
  expect((await screen.findByText('Refreshing…')).className).toBe('xp-ui-sr-only')
  expect(screen.getByRole('heading', { name: headline })).toBeTruthy()
  expect(document.querySelector('[data-skeleton]')).toBeNull()
  expect(screen.getByRole('dialog')).toBe(dialog)
  expect(group.value).toBe('control')
  expect((within(dialog).getByLabelText(/^Decision note/) as HTMLTextAreaElement).value).toBe('Keep this note')
  await act(async () => finish(json(response)))
  await screen.findByRole('heading', { name: headline })
  expect(screen.getByRole('dialog')).toBe(dialog)
  expect(group.value).toBe('control')
  expect((within(dialog).getByLabelText(/^Decision note/) as HTMLTextAreaElement).value).toBe('Keep this note')
})
test('guarded decisions require a note and typed confirmation', async () => {
  setup({ experiment: response.experiment, phases: [phaseFor(fixture('T4'))], snapshot: fixture('T4') })
  render(<ResultsBody id={1} surface={surface} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Decide' }))
  const dialog = screen.getByRole('dialog')
  await waitFor(() => expect(within(dialog).queryByText(/Loading/)).toBeNull())
  changeField(within(dialog).getByRole('combobox', { name: 'Winning version' }), { target: { value: 'variantA' } })
  const submit = within(dialog).getByRole('button', { name: 'Decide' }) as HTMLButtonElement
  expect(submit.disabled).toBe(true)
  changeField(within(dialog).getByLabelText(/^Decision note/), { target: { value: 'Owner decision' } })
  changeField(within(dialog).getByLabelText('Confirmation'), { target: { value: 'Shorter form' } })
  expect(submit.disabled).toBe(false)
})
test.each(['running', 'stopped'] as const)('older rounds never inherit running context or current-round Decide (%s)', async status => {
  const old = fixture('T4'), newest = { ...fixture('T4'), phase: 2 }
  const phases = [phaseFor(old), phaseFor(newest)]
  const fetcher = setup()
  fetcher.mockImplementation(async url => {
    if (url.includes('/xp-experiments/')) return json({ ...doc, status })
    if (url.endsWith('/preflight')) return json({ placements: [] })
    return json({ phases, snapshot: url.includes('phase=1') ? old : newest })
  })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('button', { name: 'Decide' })
  if (status === 'running') expect(container.querySelector('.xp-power')).toBeTruthy()
  changeField(screen.getByRole('combobox', { name: 'Round' }), { target: { value: '1' } })
  await screen.findByRole('table', { name: 'Registrations' })
  expect(container.querySelector('.xp-power')).toBeNull()
  const decide = screen.getByRole<HTMLButtonElement>('button', { name: 'Decide' })
  expect(decide.disabled).toBe(true)
  expect(document.getElementById(decide.getAttribute('aria-describedby')!)?.textContent).toBe('Choose the latest test round to decide.')
})
test('rollouts have no Decide; decided tests retain their frozen decision finding', async () => {
  const rollout = fixture('R3')
  const phases = [phase, { ...phaseFor(rollout), phase: 2 }]
  setup({ experiment: response.experiment, phases, snapshot, decisionSnapshot: snapshot }, { ...doc, status: 'decided', decision: { phase: 1, winnerArm: 'variantA' } } as typeof doc)
  render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('heading', { name: 'Decided: Shorter form' })
  expect(screen.getByText('Shorter form is winning: Registrations 12% higher (likely between 1% and 23%).')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull()
})
test('errors, missing and empty results render distinct states', async () => {
  for (const [status, expected] of [[403, "You don't have access to results."], [404, 'This test no longer exists.'], [500, 'Retry']] as const) {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, status)))
    const view = render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
    await screen.findByText(expected)
    view.unmount()
  }
  setup({ experiment: response.experiment, phases: [], snapshot: null })
  render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
  expect(await screen.findByText(/No results yet/)).toBeTruthy()
})
test('surface sources have no document Form or document/form hooks', () => {
  for (const name of ['ResultsBody.tsx', 'useResults.ts']) {
    const source = readFileSync(new NodeURL(`../../../../src/testSurface/surface/results/${name}`, import.meta.url), 'utf8')
    expect(source).not.toMatch(/\b(useDocumentInfo|useFormFields|Form)\b/)
  }
})

test.each(['variantA', null])('results-only readers see the actual decided winner rather than recommendation %s', async recommendedArm => {
  const decisionSnapshot = fixture('T7')
  decisionSnapshot.verdict.recommendedArm = recommendedArm
  // The editor chose another version despite the stored recommendation.
  const data = { experiment: { ...response.experiment!, status: 'decided' as const }, phases: [phase, { ...phaseFor(fixture('R3')), phase: 2 }], snapshot: decisionSnapshot, decisionSnapshot,
    decision: { phase: 1, winnerArm: 'variantB' } }
  const fetcher = setup(data)
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.includes('/xp-experiments/') ? Promise.resolve(json({}, 403)) : original(url, init))
  render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
  await screen.findByRole('heading', { name: 'Decided: One page form' })
  // The finding is worded from the frozen numbers; the decided winner is still the editor's choice.
  expect(screen.getByText(recommendedArm ? 'Shorter form is winning: Registrations 12% higher (likely between 1% and 23%).' : decisionSnapshot.verdict.finding)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull()
  expect(fetcher.mock.calls.some(([url]) => url.includes('/xp-experiments/'))).toBe(false)
})
test.each([true, false])('archived document status wins for managers; readers infer decided without a document (%s)', async canManage => {
  const decision = { phase: snapshot.phase, winnerArm: 'variantA' }
  const fetcher = setup({ ...response, experiment: undefined, decision, decisionSnapshot: snapshot }, { ...doc, status: 'archived' })
  render(<ResultsBody id={1} surface={{ ...surface, canManage }} />)
  const title = canManage ? headline : 'Decided: Shorter form'
  expect(await screen.findByRole('heading', { name: title })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: canManage ? 'Decided: Shorter form' : snapshot.verdict.headline })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull()
  expect(fetcher.mock.calls.some(([url]) => url.includes('/xp-experiments/'))).toBe(canManage)
})
test('a decided test shows the frozen collecting finding without an action to keep running', async () => {
  const collecting = fixture('T4')
  setup({ experiment: response.experiment, phases: [phaseFor(collecting)], snapshot: collecting, decisionSnapshot: collecting },
    { ...doc, status: 'decided', decision: { phase: phaseFor(collecting).phase, winnerArm: 'control' } } as typeof doc)
  render(<ResultsBody id="xp/one" surface={surface} />)
  await screen.findByRole('heading', { name: 'Decided: Original form' })
  // A decided round is over, so its frozen "collecting" result reads as stopped early.
  expect(screen.getByText('Stopped before enough data was collected.')).toBeTruthy()
  expect(screen.queryByText('Collecting data.')).toBeNull()
  expect(screen.queryByText(/Keep running|people needed in total/)).toBeNull()
})

test('confidence chart starts collapsed and opens from its summary', async () => {
  setup()
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  const details = container.querySelector<HTMLDetailsElement>('.xp-chart-details')!
  expect(details.open).toBe(false)
  expect(details.hasAttribute('open')).toBe(false)
  fireEvent.click(within(details).getByText('Likely range over time'))
  expect(details.open).toBe(true)
  expect(screen.getByRole('img')).toBeTruthy()
})
test.each(['T4', 'T7-bayesian'])('%s shows only the chance-to-win tile, and only for Bayesian results', async name => {
  const snapshot = fixture(name)
  setup({ phases: [phaseFor(snapshot)], snapshot })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  // People and days are in the page header; tiles no longer repeat them.
  const tiles = container.querySelectorAll('.xp-stat-tile')
  expect(tiles).toHaveLength(name === 'T4' ? 0 : 1)
  expect(container.querySelector('.xp-stat-tile-label')?.textContent ?? null).toBe(name === 'T4' ? null : 'Chance to win')
  if (name !== 'T4') {
    expect(tiles[0]?.querySelector('.xp-stat-tile-value')?.textContent).toBe('97.8%')
    expect(tiles[0]?.querySelector('.xp-results-swatch')).toBeTruthy()
  }
  expect(container.textContent).not.toContain('Mean')
})

test('a plain frequentist response omits both chance to win displays', async () => {
  const frequentist = fixture('T7')
  frequentist.method = 'frequentist' as typeof frequentist.method
  setup({ phases: [phaseFor(frequentist)], snapshot: frequentist })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(container.querySelectorAll('.xp-stat-tile')).toHaveLength(0)
  expect(screen.queryByText('Chance to win')).toBeNull()
})

test('results-only readers use the frozen plan without reading the manager document', async () => {
  const inconclusive = fixture('T9')
  const round = { ...phaseFor(inconclusive), plannedDurationDays: 28 }
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(round.startedAt))
  const fetcher = setup({ phases: [round], snapshot: inconclusive })
  render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
  await screen.findByRole('heading', { name: /^No clear winner yet\. Keep running to the planned end \(/ })
  expect(fetcher.mock.calls.some(([url]) => url.includes('/xp-experiments/'))).toBe(false)
})

test.each([
  { status: 'decided', hasDecisionSnapshot: true, frozen: true },
  { status: 'running', hasDecisionSnapshot: true, frozen: false },
  { status: 'stopped', hasDecisionSnapshot: true, frozen: false },
  { status: 'decided', hasDecisionSnapshot: false, frozen: false },
])('$status results use the right numbers throughout (decision snapshot: $hasDecisionSnapshot)', async ({ status, hasDecisionSnapshot, frozen }) => {
  const stored = fixture('T7-bayesian')
  const revenue = revenueSnapshot()
  stored.metrics.push({ ...revenue.metrics[0]!, role: 'secondary' }, {
    ...structuredClone(stored.metrics[0]!), metricId: 'visits', name: 'Visits', kind: 'count', role: 'secondary',
    perArm: stored.metrics[0]!.perArm.map(arm => ({ ...arm, mean: 3.5 })),
  })
  stored.params.caps = revenue.params.caps
  stored.exposures.armMismatch = 3
  const newest = structuredClone(stored)
  newest.exposures.total = 4999
  newest.exposures.armMismatch = 7
  newest.health = [{ code: 'rapid-browser-events' }]
  newest.window.to = '2026-10-31T20:00:00.000Z'
  newest.verdict.finding = newest.verdict.headline = 'Newest finding (71%).'
  newest.guardrails[0]!.status = 'warning'
  newest.params.caps.gifts!.resolvedCap = 300
  for (const metric of newest.metrics) {
    metric.perArm = metric.perArm.map(arm => ({ ...arm, n: 333, converters: 111, mean: metric.kind === 'binomial' ? .2 : 99,
      ...(arm.capped ? { capped: { resolvedCap: 300, uncappedTotal: 999, cappedCount: 9 } } : {}) }))
    metric.comparisons = metric.comparisons.map(comparison => ({ ...comparison, chanceToWin: .71 }))
  }
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(newest.window.to))
  setup({ phases: [{ ...phaseFor(stored), plannedDurationDays: 28 }], snapshot: newest, ...(hasDecisionSnapshot ? { decisionSnapshot: stored } : {}),
    decision: { phase: 1, winnerArm: 'variantA' }, series: response.series }, { ...doc, status })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  const tiles = container.querySelectorAll('.xp-stat-tile-value')
  expect(tiles).toHaveLength(1)
  expect(tiles[0]?.textContent).toBe(frozen ? '97.8%' : '71.0%')
  const primary = screen.getByRole('table', { name: 'Registrations' })
  const variantRow = within(primary).getByRole('rowheader', { name: 'Shorter form' }).parentElement!
  const primaryCells = within(variantRow).getAllByRole('cell')
  expect(primaryCells[0]?.textContent).toBe(frozen ? '1,980' : '333')
  expect(primaryCells[1]?.textContent).toBe(frozen ? '887' : '111')
  expect(primaryCells[5]?.textContent).toBe(frozen ? '97.8%' : '71.0%')
  const guardrail = screen.getByRole('table', { name: 'Completed lessons' })
  expect(within(guardrail).getAllByRole('cell')[1]?.textContent).toBe(frozen ? '80.0%' : '20.0%')
  const visits = screen.getByRole('table', { name: 'Visits' })
  expect(within(visits).getAllByRole('cell')[1]?.textContent).toBe(frozen ? '3.5' : '99')
  const gifts = screen.getByRole('table', { name: 'Gifts' })
  expect(within(gifts).getAllByText(frozen ? '0 capped at $100.00' : '9 capped at $300.00')).toHaveLength(3)
  expect(screen.getByText(frozen ? '3 ignored.' : '7 ignored.')).toBeTruthy()
  expect(screen.getByText(RESULTS_COPY.rapidBrowserEvents)).toBeTruthy()
  // The guardrail's table badges only a status that needs attention.
  expect(guardrail.closest('.xp-results-block')?.querySelector('.xp-quality-chip')?.textContent ?? null).toBe(frozen ? null : 'Watch')
  if (frozen) expect(screen.getByText('Shorter form is winning: 97% chance of being better.')).toBeTruthy()
  // The decision's numbers never move, so the page says why and offers no Recompute.
  expect(container.querySelector('.xp-results-as-of')?.textContent ?? null).toEqual(frozen ? expect.stringMatching(/^numbers from [A-Z][a-z]{2} \d{1,2}, \d{4}, used for the decision$/) : null)
  expect(screen.queryByRole('button', { name: 'Refresh results' }) === null).toBe(frozen)
  // The headline is worded from the newest stored numbers (71%), not the frozen ones.
  if (status !== 'decided') expect(screen.getByRole('heading', { name: 'Shorter form is winning: 71% chance of being better.' })).toBeTruthy()
  for (const table of screen.getAllByRole('table')) {
    expect(table.parentElement?.getAttribute('aria-label')).toBe(table.querySelector('caption')?.textContent)
    expect(table.parentElement?.tabIndex).toBe(0)
  }
  // The confidence chart retains the endpoint's historical series.
  fireEvent.click(screen.getByText('Likely range over time'))
  expect(screen.getByRole('img').querySelector('[data-series="variantA"] path')?.getAttribute('d')).toBeTruthy()
})

test('shipping round keeps the newest snapshot even when a decision snapshot is present', async () => {
  const rollout = fixture('R3')
  setup({ phases: [phase, phaseFor(rollout)], snapshot: rollout, decisionSnapshot: fixture('T7-bayesian'),
    decision: { phase: 1, winnerArm: 'variantA' } }, { ...doc, status: 'decided' })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  changeField(screen.getByRole('combobox', { name: 'Round' }), { target: { value: String(rollout.phase) } })
  const headline = 'Since shipping Shorter form: Registrations 12% higher than for people still seeing Original form (likely between 3% and 21%).'
  await screen.findByRole('heading', { name: headline })
  expect(container.querySelector('.xp-stat-tile-value')).toBeNull()
  // The headline already says "Since shipping …", so the line above it is not repeated.
  expect(container.querySelector('.xp-since-shipping')).toBeNull()
})
test.each([0, 1])('a rollout with a missing winner and %s mismatched beacons recommends a refresh once', async armMismatch => {
  const rollout = fixture('R3')
  rollout.winnerArm = null
  rollout.exposures.armMismatch = armMismatch
  setup({ phases: [phaseFor(rollout)], snapshot: rollout }, { ...doc, status: 'decided' })
  render(<ResultsBody id={1} surface={surface} />)
  const message = await screen.findByText(`${RESULTS_COPY.missingWinner} ${RESULTS_COPY.missingWinnerNext}`)
  expect(message.classList.contains('xp-recommendation')).toBe(true)
  expect(screen.getAllByText(RESULTS_COPY.missingWinner, { exact: false })).toHaveLength(1)
  expect(screen.queryByText(RESULTS_COPY.qualityOK)).toBeNull()
  expect(Boolean(screen.queryByText(RESULTS_COPY.mismatch))).toBe(armMismatch > 0)
})
test('data quality opens automatically for Watch and stays collapsed for OK', async () => {
  setup({ ...response, snapshot: { ...snapshot, exposures: { ...snapshot.exposures, armMismatch: 1 } } })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(container.querySelector<HTMLDetailsElement>('.xp-data-quality')?.open).toBe(true)
  expect(container.querySelector('.xp-data-quality summary')?.textContent).toBe('Data qualityWatch')
})
test('archived test initially requests the decision round rather than a newer rollout', async () => {
  const rollout = { ...fixture('R3'), phase: 2 }
  const phases = [phase, phaseFor(rollout)]
  const fetcher = setup()
  fetcher.mockImplementation(async url => url.includes('/xp-experiments/') ? json({ ...doc, status: 'archived', decision: { phase: 1, winnerArm: 'variantA' } })
    : url.endsWith('/preflight') ? json({ placements: [] })
      : json({ phases, snapshot: url.includes('phase=1') ? snapshot : rollout }))
  render(<ResultsBody id={1} surface={surface} />)
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Round' }) as HTMLButtonElement).value).toBe('1'))
  await screen.findByRole('heading', { name: headline })
  expect(fetcher.mock.calls.some(([url]) => url.includes('phase=1'))).toBe(true)
})
test('reader sees the round but never the analysis method', async () => {
  setup()
  render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(screen.getByRole('combobox', { name: 'Round' })).toBeTruthy()
  expect(screen.queryByText(/Sequential|Bayesian/)).toBeNull()
})
test('flag placements without preview or editor links do not render dead-end rows', async () => {
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.includes('/xp-experiments/') ? Promise.resolve(json({ ...doc, flagPoint: 'signup-choice' }))
    : url.endsWith('/preflight') ? Promise.resolve(json({ placements: [
      { collection: 'signup-choice', id: 'variantA', title: 'Signup page', ok: true },
      { collection: 'signup-choice', id: 'variantA', title: 'Another signup page', ok: true },
    ] })) : original(url, init))
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(screen.queryByText('Another signup page')).toBeNull()
  expect(screen.queryByText(/Preview isn't set up/)).toBeNull()
  expect(container.querySelectorAll('.xp-preview-row')).toHaveLength(0)
  expect(container.textContent).not.toMatch(/placed \d+ times/)
  expect(screen.queryByRole('heading', { name: 'Preview links' })).toBeNull()
})
test('Decide receives the localized warning from the existing preflight request', async () => {
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.endsWith('/preflight') ? Promise.resolve(json({ placements: [], checks: [
    { code: 'make-content-unsupported', ok: true, warning: true, detail: 'Landing page' },
  ] })) : original(url, init))
  render(<ResultsBody id={1} surface={surface} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Decide' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText("Landing page has more than one language, so Make it the content isn't available for it; you'll copy the winning version by hand.")).toBeTruthy()
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/preflight'))).toHaveLength(1)
})


test('only the primary block emphasises the leader alongside guardrail and supporting tables', async () => {
  const snapshot = fixture('T7')
  snapshot.metrics.push({ ...snapshot.metrics[0]!, metricId: 'supporting', name: 'Supporting outcome', role: 'secondary' })
  setup({ phases: [phaseFor(snapshot)], snapshot })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  const primary = await screen.findByRole('table', { name: 'Registrations' })
  const guardrail = screen.getByRole('table', { name: 'Completed lessons' })
  const supporting = screen.getByRole('table', { name: 'Supporting outcome' })
  expect(container.querySelectorAll('.is-lead')).toHaveLength(1)
  expect(primary.closest('.xp-results-block')?.querySelector('.is-lead')).toBeTruthy()
  expect(guardrail.querySelector('.is-lead')).toBeNull()
  expect(supporting.querySelector('.is-lead')).toBeNull()
})
test.each([['T7', 'sequential'], ['T7-bayesian', 'bayesian']] as const)('manager sees the %s analysis method in Data quality, not beside the round', async (name, method) => {
  const snapshot = fixture(name)
  setup({ phases: [phaseFor(snapshot)], snapshot })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(container.querySelector('.xp-data-quality')?.textContent).toContain(RESULTS_COPY.methodNotes[method])
  expect(container.querySelector('.xp-round-meta')?.textContent).not.toMatch(/Sequential|Bayesian/)
})
test('readers do not see the analysis method', async () => {
  setup()
  const { container } = render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(container.querySelector('.xp-data-quality')?.textContent).not.toContain(RESULTS_COPY.methodNotes.sequential)
})
test('Refresh results sits beside the round picker in the verdict card', async () => {
  setup()
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  const refresh = screen.getByRole('button', { name: 'Refresh results' })
  expect(refresh.closest('.xp-verdict-meta')).toBe(container.querySelector('.xp-round-meta')!.parentElement)
  expect(refresh.closest('.xp-results-refresh')?.textContent).toMatch(/Updated /)
})
test('readers see when a decided round was recorded, with no leading separator and no Recompute', async () => {
  const stored = fixture('T7-bayesian')
  setup({ phases: [phaseFor(stored)], snapshot: stored, decisionSnapshot: stored, decision: { phase: 1, winnerArm: 'variantA' } })
  const { container } = render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(container.querySelector('.xp-results-as-of')?.textContent).toMatch(/^numbers from [A-Z][a-z]{2} \d{1,2}, \d{4}, used for the decision$/)
  expect(screen.queryByRole('button', { name: 'Refresh results' })).toBeNull()
})

test('results renders the legacy goal fairness notice', async () => {
  const notice = "Goal fairness isn't checked for tests started before this update."
  setup({ ...response, snapshot: { ...snapshot, goalFairnessNotice: notice } })
  render(<ResultsBody id={1} surface={surface} />)
  expect(await screen.findByText(notice)).toBeTruthy()
}, 5_000) // Measured 11 ms locally; cap exceeds 3×.

const clickPhase = { ...phase, metrics: phase.metrics.map(metric => metric.role === 'primary' ? { ...metric, clickGoal: true as const } : metric) }
const browserPhase = { ...phase, metrics: phase.metrics.map(metric => metric.role === 'primary' ? { ...metric, browserWritable: true as const } : metric) }
test.each(['running', 'stopped', 'decided', 'archived'])('a %s round mentions the click caution once, in Data quality', async status => {
  setup({ ...response, phases: [clickPhase] }, { ...doc, status })
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  const notes = await screen.findAllByText(METRICS_COPY.clickPrimary)
  expect(notes).toHaveLength(1)
  expect(notes[0]!.closest('.xp-data-quality')).toBeTruthy()
  expect(container.querySelector('.xp-verdict-hero')?.textContent).not.toMatch(/bots|browsers report/)
  expect(screen.queryByText(METRICS_COPY.browserWritablePrimary)).toBeNull()
  // A plain note never badges the panel.
  expect(container.querySelector('.xp-data-quality summary .xp-quality-chip')).toBeNull()
})

test('a click supporting goal does not add the caution', async () => {
  setup({ ...response, phases: [{ ...phase, metrics: phase.metrics.map(metric => metric.role !== 'primary' ? { ...metric, clickGoal: true as const } : metric) }] })
  render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(screen.queryByText(METRICS_COPY.clickPrimary)).toBeNull()
  expect(screen.queryByText(RESULTS_COPY.browserBots)).toBeNull()
})

test('a browser-reported main goal gets the browser caution once, also for readers', async () => {
  setup({ ...response, phases: [browserPhase] })
  const { container } = render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
  const notes = await screen.findAllByText(RESULTS_COPY.browserBots)
  expect(notes).toHaveLength(1)
  expect(notes[0]!.closest('.xp-data-quality')).toBeTruthy()
  expect(container.querySelector('.xp-verdict-hero')?.textContent).not.toContain('bots')
  expect(screen.queryByText(METRICS_COPY.clickPrimary)).toBeNull()
})

test('rounds with different primary sources show the click caution only for the click round', async () => {
  const secondSnapshot = { ...snapshot, phase: 2 }
  const phases = [clickPhase, phaseFor(secondSnapshot)]
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.includes('/results')
    ? Promise.resolve(json({ ...response, phases, snapshot: url.includes('phase=1') ? snapshot : secondSnapshot }))
    : original(url, init))
  render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(screen.queryByText(METRICS_COPY.clickPrimary)).toBeNull()
  changeField(screen.getByRole('combobox', { name: 'Round' }), { target: { value: '1' } })
  expect(await screen.findByText(METRICS_COPY.clickPrimary)).toBeTruthy()
  changeField(screen.getByRole('combobox', { name: 'Round' }), { target: { value: '2' } })
  await waitFor(() => expect(screen.queryByText(METRICS_COPY.clickPrimary)).toBeNull())
})

test('results resolves placement warnings by page path and batched block ids and links their titles', async () => {
  const data = { ...response, snapshot: { ...snapshot, health: [
    { code: 'placement-unchecked' as const, detail: { collection: 'pages', path: '/landing' } },
    { code: 'placement-unchecked' as const, detail: { collection: 'posts', id: 9, path: '/article' } },
    { code: 'placement-unchecked' as const, detail: {} },
  ] } }
  const fetcher = setup(data)
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.includes('/xp/pages?') ? Promise.resolve(json({ docs: [{ id: 7, title: 'Landing title' }] }))
    : url.includes('/posts?') ? Promise.resolve(json({ docs: [{ id: 9, title: 'Article title' }] })) : original(url, init))
  render(<ResultsBody id={1} surface={{ ...surface, collectionTitles: { posts: 'title' } }} />)
  expect((await screen.findByRole('link', { name: 'Open Landing title' })).getAttribute('href')).toBe('/admin/collections/pages/7')
  expect((await screen.findByRole('link', { name: 'Open Article title' })).getAttribute('href')).toBe('/admin/collections/posts/9')
  expect(screen.getByText(/This page couldn't be checked/)).toBeTruthy()
  expect(fetcher.mock.calls.filter(call => call[0].includes('/xp/pages?'))).toHaveLength(1)
  expect(fetcher.mock.calls.filter(call => call[0].includes('/posts?'))).toHaveLength(1)
})

test.each([true, false])('results shell links the Tests crumb only for managers: %s', canManage => {
  render(<ReaderResultsShell surface={{ ...surface, canManage }} data={response}><p>Results</p></ReaderResultsShell>)
  const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
  expect(crumbs.textContent).toContain('Tests')
  expect(within(crumbs).queryByRole('link', { name: 'Tests' })?.getAttribute('href') ?? null)
    .toBe(canManage ? '/admin/collections/xp-experiments' : null)
})

test('results show frozen audience summaries and the audience health notes', async () => {
  setup({ ...response, phases: [{ ...phase, cohortSummaries: ['People who saw Early checkout in Signup (round 2)'] }],
    snapshot: { ...snapshot, exposures: { ...snapshot.exposures, cohortExits: 12 }, health: [{ code: 'cohort-no-exposures' }] } })
  render(<ResultsBody id={1} surface={surface} />)
  expect(await screen.findByText('Who took part')).toBeTruthy()
  expect(screen.getByText('People who saw Early checkout in Signup (round 2)')).toBeTruthy()
  fireEvent.click(screen.getByText('Data quality'))
  expect(screen.getByText(/No one has seen this test in its first hour/)).toBeTruthy()
  expect(screen.getByText('12 people left this audience after they first saw the test. They stay in the results, and saw the Original afterwards.')).toBeTruthy()
})

test.each([
  ['stopped', '2026-10-30T00:00:00Z', 'Stopped before enough data was collected.', 'Collecting data.'],
  ['paused', null, 'Collecting data.', 'Stopped before enough data was collected.'],
] as const)('a %s round reads as the page says it should', async (status, endedAt, shownText, absent) => {
  const collecting = fixture('T4')
  setup({ experiment: { ...response.experiment!, status }, phases: [{ ...phaseFor(collecting), endedAt }], snapshot: collecting }, { ...doc, status })
  render(<ResultsBody id="round-state" surface={surface} />)
  expect(await screen.findByRole('heading', { name: shownText })).toBeTruthy()
  expect(screen.queryByText(absent)).toBeNull()
}, 5_000) // Measured well under 1 s locally; cap exceeds 3×.

test.each([
  [true, 'Refresh results. If this keeps happening, contact a developer.'],
  [false, 'Ask whoever manages this test to refresh the results. If this keeps happening, contact a developer.'],
])('an unavailable result names a step the person can take (manager: %s)', async (canManage, action) => {
  const broken = fixture('T1')
  const fetcher = setup({ experiment: response.experiment, phases: [phaseFor(broken)], snapshot: broken })
  if (!canManage) {
    const original = fetcher.getMockImplementation()!
    fetcher.mockImplementation((url, init) => url.includes('/xp-experiments/') ? Promise.resolve(json({}, 403)) : original(url, init))
  }
  render(<ResultsBody id="broken" surface={{ ...surface, canManage }} />)
  expect(await screen.findByRole('heading', { name: `Results can't be shown: Registrations couldn't be read. ${action}` })).toBeTruthy()
  expect(Boolean(screen.queryByRole('button', { name: RESULTS_COPY.recompute }))).toBe(canManage)
}, 5_000) // Measured well under 1 s locally; cap exceeds 3×.

test('the page\'s own readiness read gives Edit on page from the first frame, and a status read keeps actions in place', async () => {
  const fetcher = setup()
  const pages = [{ collection: 'pages', id: 'page', title: 'Landing page', url: '/preview', editorUrl: '/admin/puck/page' }]
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.endsWith('/preflight') ? Promise.resolve(json({ placements: pages, checks: [] })) : original(url, init))
  const seen: Array<{ edit: boolean; decide: boolean }> = []
  const renderPage = ({ children, editOnPage, roundActions }: import('../../../../src/testSurface/surface/results/ResultsBody.js').ResultsPageParts) => {
    seen.push({ edit: editOnPage !== null, decide: Boolean(roundActions.decide) })
    return <>{editOnPage}{roundActions.decide}{children}</>
  }
  const preflight = { placements: pages, checks: [] } as unknown as import('../../../../src/types/endpoints.js').PreflightResult
  const { rerender } = render(<ResultsBody id={1} surface={surface} preflight={preflight} renderPage={renderPage} />)
  await screen.findByRole('heading', { name: headline })
  expect(seen.every(frame => frame.edit)).toBe(true)
  rerender(<ResultsBody id={1} surface={surface} preflight={preflight} renderPage={renderPage} statusReadPending />)
  const decide = screen.getByRole('button', { name: 'Decide' }) as HTMLButtonElement
  expect(decide.disabled).toBe(true)
}, 5_000) // Measured well under 1 s locally; cap exceeds 3×.

test('too few people in a running round is normal: no badge anywhere, and Data quality starts closed', async () => {
  const collecting = fixture('T4')
  setup({ experiment: response.experiment, phases: [phaseFor(collecting)], snapshot: collecting }, doc)
  const { container } = render(<ResultsBody id={1} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  const quality = container.querySelector<HTMLDetailsElement>('.xp-data-quality')!
  expect(quality.open).toBe(false)
  expect(quality.querySelector('summary')?.textContent).toBe('Data qualityOK')
  expect(within(quality).getByText(RESULTS_COPY.tooFew)).toBeTruthy()
  expect(within(quality).getByText(RESULTS_COPY.tooFewNext)).toBeTruthy()
  expect(within(quality).getByText(RESULTS_COPY.methodNotes.sequential)).toBeTruthy()
  // The guardrail is still filling up, which is expected while the round runs.
  expect(container.querySelector('.xp-quality-chip')).toBeNull()
  expect(screen.queryByText(RESULTS_COPY.guardrails.insufficient)).toBeNull()
})

const stoppedAt = '2026-10-30T20:00:00.000Z'
function stoppedRound(computedAt: string, status = 'stopped') {
  const collecting = { ...fixture('T4-stopped'), computedAt }
  setup({ experiment: { ...response.experiment!, status: status as 'stopped' }, phases: [{ ...phaseFor(collecting), endedAt: stoppedAt }], snapshot: collecting }, { ...doc, status })
  return render(<ResultsBody id={1} surface={surface} />)
}
test.each(['stopped', 'archived'])('a %s round speaks in the past, with nothing left to collect and one badge', async status => {
  const { container } = stoppedRound('2026-10-30T21:00:00.000Z', status)
  await screen.findByRole('table', { name: 'Registrations' })
  const quality = container.querySelector<HTMLDetailsElement>('.xp-data-quality')!
  expect(container.textContent).not.toContain(RESULTS_COPY.tooFewNext)
  expect(container.textContent).not.toContain(RESULTS_COPY.methodNotes.sequential)
  expect(within(quality).getByText(RESULTS_COPY.tooFewEnded)).toBeTruthy()
  expect(within(quality).getByText(RESULTS_COPY.methodNotesEnded.sequential)).toBeTruthy()
  expect(container.textContent).not.toMatch(/keep collecting|while the test runs/i)
  // One signal: the heading's badge, not a second one on its only row.
  expect(quality.open).toBe(true)
  expect(quality.querySelectorAll('.xp-quality-chip')).toHaveLength(1)
  expect(quality.querySelector('summary .xp-quality-chip')?.textContent).toBe('Watch')
  // A guardrail that ended without enough data is worth saying.
  expect(screen.getByText(RESULTS_COPY.guardrails.insufficient).classList.contains('xp-quality-chip')).toBe(true)
})
test('a stopped round keeps Refresh results during the late-beacon grace, while its results can still change', async () => {
  stoppedRound('2026-10-31T19:00:00.000Z')
  await screen.findByRole('table', { name: 'Registrations' })
  expect(screen.getByRole('button', { name: 'Refresh results' })).toBeTruthy()
})
test('a stopped round whose results are final has no Refresh results', async () => {
  const { container } = stoppedRound('2026-10-31T21:00:00.000Z')
  await screen.findByRole('table', { name: 'Registrations' })
  expect(screen.queryByRole('button', { name: 'Refresh results' })).toBeNull()
  expect(container.querySelector('.xp-results-refresh')).toBeNull()
  expect(screen.getByRole('combobox', { name: 'Round' })).toBeTruthy()
})

// One line for every status: a running card's headline wraps where an ended card has a reason line,
// so a second skeleton line made the table jump up about 28 px when the running card loaded.
test.each([['running', 1], ['stopped', 1]] as const)('the first-load skeleton of a %s test has one verdict line under the headline (%i)', async (status, lines) => {
  const fetcher = setup(response, { ...doc, status })
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation(async (url, init) => url.includes('/results') ? new Promise<Response>(() => {}) : original(url, init))
  const { container } = render(<ResultsBody id={1} surface={surface} liveDocument={{ ...doc, status } as never} />)
  expect(container.querySelectorAll('[data-skeleton] .xp-verdict-hero > p')).toHaveLength(lines)
})
test('the first-load skeleton without the test document has the same one-line card', () => {
  const fetcher = setup()
  fetcher.mockImplementation(() => new Promise<Response>(() => {}))
  const { container } = render(<ResultsBody id={1} surface={{ ...surface, canManage: false }} />)
  expect(container.querySelectorAll('[data-skeleton] .xp-verdict-hero > p')).toHaveLength(1)
})

test('a re-scheduled test keeps the round picker for its ended round, and the upcoming round reads plainly', async () => {
  const start = Date.parse('2026-12-18T14:00:00Z')
  vi.spyOn(Date, 'now').mockReturnValue(start - 60_000)
  const stored = fixture('T4-stopped')
  const previous = { ...phaseFor(stored), endedAt: stored.window.to }
  const upcoming = { ...previous, phase: previous.phase + 1, startedAt: new Date(start).toISOString(), endedAt: null }
  const fetcher = setup({ ...response, phases: [previous, upcoming], snapshot: null })
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => String(url).includes(`phase=${previous.phase}`)
    ? Promise.resolve(json({ ...response, phases: [previous, upcoming], snapshot: stored })) : original(url, init))
  const live = { ...doc, phase: upcoming.phase, startedAt: upcoming.startedAt } as never
  const { container } = render(<ResultsBody id="rescheduled" surface={surface} liveDocument={live} />)
  expect(container.querySelector('[data-skeleton]')).toBeNull()
  const round = await screen.findByRole<HTMLButtonElement>('combobox', { name: 'Round' })
  await waitFor(() => expect(round.value).toBe(String(upcoming.phase)))
  expect(screen.getByText(RESULTS_COPY.notStarted)).toBeTruthy()
  expect(screen.queryByText(/No results yet|within the hour/)).toBeNull()
  expect(container.querySelector('[data-skeleton]')).toBeNull()
  expect(screen.queryByRole('button', { name: RESULTS_COPY.recompute })).toBeNull()
  changeField(round, { target: { value: String(previous.phase) } })
  expect(await screen.findByRole('table', { name: 'Registrations' })).toBeTruthy()
  expect(screen.queryByText(RESULTS_COPY.notStarted)).toBeNull()
})
test('a first-time scheduled test with no ended round shows only the plain line', async () => {
  const start = Date.parse('2026-12-18T14:00:00Z')
  vi.spyOn(Date, 'now').mockReturnValue(start - 60_000)
  const fetcher = setup({ ...response, phases: [{ ...phase, startedAt: new Date(start).toISOString(), endedAt: null }], snapshot: null })
  render(<ResultsBody id="first-schedule" surface={surface} liveDocument={{ ...doc, startedAt: new Date(start).toISOString() } as never} />)
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes('/results'))).toBe(true))
  await act(async () => {})
  expect(screen.getByText(RESULTS_COPY.notStarted)).toBeTruthy()
  expect(screen.queryByRole('combobox', { name: 'Round' })).toBeNull()
})
