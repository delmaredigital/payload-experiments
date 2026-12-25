// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Profiler, useCallback, useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
vi.mock('@payloadcms/ui', async () => ({
  ...(await import('../_helpers/payloadUiMock.js')).payloadUiMock(),
  useStepNav: usePersistentStepNav,
}))
import { classifyReadinessRead } from '../../../src/testSurface/readinessRead.js'
import { setStepNav } from '../_helpers/payloadUiMock.js'
import { ResultsRoute } from '../../../src/admin/surface/ResultsRoute.js'
import { TestsSurface } from '../../../src/admin/views/TestsSurfaceClient.js'
import type { ResultsResponse } from '../../../src/types/endpoints.js'
import { preflight, props } from './readiness/fixtures.js'

function usePersistentStepNav() {
  type Item = { label: string; url?: string }
  const [stepNav, setItems] = useState<Item[]>([])
  const publish = useCallback((items: Item[]) => {
    setStepNav(items)
    setItems(items)
  }, [])
  return { stepNav, setStepNav: publish }
}

const mocks = vi.hoisted(() => ({ hook: vi.fn(), body: vi.fn(), data: undefined as ResultsResponse | undefined }))
vi.mock('../../../src/testSurface/surface/useTestDocument.js', () => ({ useTestDocument: mocks.hook }))
vi.mock('../../../src/testSurface/surface/results/ResultsBody.js', () => ({ ResultsBody: (input: { renderPage?: (parts: import('../../../src/testSurface/surface/results/ResultsBody.js').ResultsPageParts) => import('react').ReactNode }) => { mocks.body(input); return input.renderPage ? input.renderPage({ children: <p>Results body</p>, roundActions: { decide: <button>Decide</button> }, editOnPage: null, released: null, data: mocks.data }) : <p>Results body</p> } }))
vi.mock('../../../src/testSurface/surface/readiness/parts.js', () => ({ readinessParts: {
  Banner: () => <p>Readiness banner</p>, SaveStatus: () => <span>Save status</span>,
} }))
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.data = undefined })
test('managers see Shell title, kind, status, subtitle, header actions and results body', async () => {
  const p = props({ id: 12, status: 'running' })
  mocks.hook.mockReturnValue(p.test)
  render(<TestsSurface {...p.surface} route="results" id="12" canReadResults />)
  expect(mocks.hook).toHaveBeenCalledWith('12', { apiRoute: '/custom-api', contentLocale: undefined })
  expect(screen.getByRole('heading', { name: 'Headline', level: 1 })).toBeTruthy()
  expect(document.title).toBe('Headline · Tests')
  expect(setStepNav).toHaveBeenLastCalledWith([
    { label: 'Tests', url: '/admin/collections/xp-experiments' }, { label: 'Headline', url: '/admin/experiments/12' }, { label: 'Results' },
  ])
  // The status line holds its place until the people count is read (here it cannot be), then shows.
  await waitFor(() => expect(screen.getAllByText('Running')).toHaveLength(2))
  fireEvent.click(screen.getByRole('button', { name: 'Actions for Headline' }))
  expect(screen.getByRole('menuitem', { name: 'Stop' }).closest('header')).toBeTruthy()
  // The breadcrumb is the way back to setup; the header no longer repeats it.
  expect(screen.queryByRole('link', { name: 'Back to setup' })).toBeNull()
  expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Headline' }).getAttribute('href')).toBe('/admin/experiments/12')
  expect(screen.queryByRole('link', { name: 'Results' })).toBeNull()
  expect(screen.getByText('Results body')).toBeTruthy()
})

test('the results header shows the pausing manager from preflight', () => {
  const pausedAt = '2026-12-12T15:00:00.000Z'
  const p = props({ id: 12, status: 'paused', pausedAt }, { preflight: { ...preflight(), pauseAttribution: { name: 'Morgan Lee', pausedAt } } })
  mocks.hook.mockReturnValue(p.test)
  render(<TestsSurface {...p.surface} route="results" id="12" />)
  expect(screen.getByText('Paused by Morgan Lee on Dec 12').closest('header')).toBeTruthy()
})

test('navigating to another test’s results never displays the previous test in the breadcrumb', () => {
  const first = props({ id: '12', name: 'First test' })
  const second = props({ id: '13', name: 'Second test' })
  const loading = props({}, { loadState: 'loading', doc: null })
  const committedCrumbs: string[] = []
  const results = (id: string) => <Profiler id="results" onRender={() => {
    // Record the committed shell before passive effects can publish the new breadcrumbs.
    committedCrumbs.push(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent ?? '')
  }}><TestsSurface {...first.surface} route="results" id={id} canReadResults /></Profiler>

  mocks.hook.mockReturnValue(first.test)
  const { rerender } = render(results('12'))
  expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'First test' }).getAttribute('href')).toBe('/admin/experiments/12')

  committedCrumbs.length = 0
  mocks.hook.mockReturnValue(loading.test)
  rerender(results('13'))
  expect(screen.getByRole('status').textContent).toBe('Loading results…')
  expect(committedCrumbs.length).toBeGreaterThan(0)
  for (const crumbs of committedCrumbs) expect(crumbs).not.toContain('First test')
  // No stand-in "Test" while the name loads.
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toBe('Tests››Results')
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).querySelector('.xp-ui-skeleton-bar')).not.toBeNull()

  mocks.hook.mockReturnValue(second.test)
  rerender(results('13'))
  expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Second test' }).getAttribute('href')).toBe('/admin/experiments/13')
})

test('a loading manager page is one skeleton: title bar, status line, action and menu, verdict card and table', () => {
  const loading = props({}, { loadState: 'loading', doc: null })
  mocks.hook.mockReturnValue(loading.test)
  const { container } = render(<TestsSurface {...loading.surface} route="results" id="12" canReadResults />)
  expect(mocks.body).not.toHaveBeenCalled()
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  expect(screen.queryByText('Test')).toBeNull()
  const status = screen.getByRole('status')
  expect(status.textContent).toBe('Loading results…')
  expect(status.className).toBe('xp-ui-sr-only')
  const header = container.querySelector('header')!
  expect(header.querySelector('.xp-tests-shell-title > .xp-ui-skeleton-bar--display')).not.toBeNull()
  expect(header.querySelector('.xp-tests-shell-subtitle > .xp-ui-skeleton-bar--small')).not.toBeNull()
  expect(header.querySelectorAll('.xp-results-header-actions > .xp-ui-skeleton-bar')).toHaveLength(2)
  const body = container.querySelector('main [data-skeleton] > .xp-results')!
  expect(body.querySelector('.xp-verdict-hero > .xp-ui-skeleton-bar--display')).not.toBeNull()
  expect(body.querySelector('.xp-verdict-hero .xp-verdict-meta')).not.toBeNull()
  expect(body.querySelectorAll('.xp-results-block .xp-data-table-wrap > .xp-ui-skeleton-row')).toHaveLength(3)
  expect(container.querySelectorAll('[data-skeleton]')).toHaveLength(1)
})

test('the managed and reader results bodies frame their first load with the same skeleton page', () => {
  const p = props({ id: 12, status: 'running' })
  mocks.hook.mockReturnValue(p.test)
  render(<ResultsRoute id="12" surface={p.surface} />)
  const managed = mocks.body.mock.lastCall![0] as { renderLoading?: (skeleton: import('react').ReactNode) => import('react').ReactNode }
  cleanup()
  const { container } = render(<>{managed.renderLoading!(<p>Skeleton body</p>)}</>)
  expect(container.querySelector('.xp-results-shell .xp-tests-shell-title > .xp-ui-skeleton-bar--display')).not.toBeNull()
  expect(container.querySelectorAll('.xp-results-header-actions > .xp-ui-skeleton-bar')).toHaveLength(2)
  expect(screen.getByText('Skeleton body').closest('main')).toBeTruthy()
  cleanup()
  render(<ResultsRoute id="12" surface={{ ...p.surface, canManage: false, canReadResults: true }} />)
  const reader = mocks.body.mock.lastCall![0] as typeof managed
  cleanup()
  const shell = render(<>{reader.renderLoading!(<p>Skeleton body</p>)}</>).container
  expect(shell.querySelector('.xp-results-shell .xp-tests-shell-title > .xp-ui-skeleton-bar--display')).not.toBeNull()
  // Readers have no Decide or "…" menu, so their header reserves none.
  expect(shell.querySelector('.xp-results-header-actions')).toBeNull()
})

test('results-only readers render the body without requesting the manager document or showing forbidden copy', () => {
  const { surface } = props()
  render(<ResultsRoute id="12" surface={{ ...surface, canManage: false, canReadResults: true }} />)
  expect(mocks.hook).not.toHaveBeenCalled()
  expect(mocks.body).toHaveBeenCalledWith(expect.objectContaining({ id: '12', surface: { ...surface, canManage: false, canReadResults: true } }))
  expect(screen.getByText('Results body')).toBeTruthy()
  expect(screen.queryByLabelText('Test name')).toBeNull()
  expect(screen.queryByText(/access/)).toBeNull()
})
test('a manager can retry a failed document read while results remain available', () => {
  const p = props({}, { loadState: 'error', doc: null, preflightRead: classifyReadinessRead(503, undefined, 1, { kind: 'document' }) })
  mocks.hook.mockReturnValue(p.test)
  render(<ResultsRoute id="12" surface={p.surface} />)
  expect(screen.getByText("Couldn't load this test.")).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  expect(screen.getByText('Results body')).toBeTruthy()
})

test('the breadcrumb link back to setup supports the root admin route', () => {
  const p = props({ id: 12, status: 'running' })
  mocks.hook.mockReturnValue(p.test)
  render(<ResultsRoute id={12} surface={{ ...p.surface, adminRoute: '/' }} />)
  expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Headline' }).getAttribute('href')).toBe('/experiments/12')
})


test.each([
  ['missing', 404, 'This test no longer exists.'],
  ['forbidden', 403, "You don't have access to this test."],
] as const)('a manager sees only the header message for %s', (loadState, status, message) => {
  const p = props({}, { loadState, doc: null, preflightRead: classifyReadinessRead(status, undefined, 1, { kind: 'document' }) })
  mocks.hook.mockReturnValue(p.test)
  render(<ResultsRoute id="12" surface={p.surface} />)
  expect(screen.getAllByText(message)).toHaveLength(1)
  expect(mocks.body).not.toHaveBeenCalled()
  expect(screen.queryByText('Results body')).toBeNull()
})

test.each([
  ['running', 'block', ['Decide'], ['Pause', 'Add a goal', 'Let more people in', 'Stop']],
  ['decided', 'block', ['Make it the content'], ['Discard winner']],
  ['archived', 'page', [], ['Delete test']],
] as const)('%s %s shows one action and keeps every other action in the header menu', (status, kind, visible, menu) => {
  const p = props({ id: 12, status, kind, decision: { phase: 1, winnerArm: 'variantA' } })
  mocks.hook.mockReturnValue(p.test)
  const { container } = render(<ResultsRoute id={12} surface={{ ...p.surface, canReadResults: true }} />)
  const header = container.querySelector('.xp-tests-shell-header')!
  const trigger = within(header as HTMLElement).getByRole('button', { name: 'Actions for Headline' })
  expect(Array.from(header.querySelectorAll('.xp-tests-shell-actions button')).filter(el => el !== trigger).map(el => el.textContent)).toEqual(visible)
  fireEvent.click(trigger)
  expect(within(header as HTMLElement).getAllByRole('menuitem').map(el => el.getAttribute('aria-label'))).toEqual(menu)
  expect(header.querySelector('.xp-ui-button-group a')).toBeNull()
  expect(screen.getByRole('link', { name: 'Headline' }).getAttribute('href')).toBe('/admin/experiments/12')
  expect(header.querySelector('.xp-tests-shell-subtitle')).toBeTruthy()
  if (status === 'running') {
    expect(screen.getByRole('menuitem', { name: 'Stop' }).classList.contains('xp-tests-menu-item--danger')).toBe(true)
  }
})

function stubDialogs() {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open') }
}
test('choosing Stop from the header menu opens its confirmation', () => {
  stubDialogs()
  const p = props({ id: 12, status: 'running' })
  mocks.hook.mockReturnValue(p.test)
  render(<ResultsRoute id={12} surface={{ ...p.surface, canReadResults: true }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Actions for Headline' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Stop' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(screen.queryByRole('menu')).toBeNull()
})

test('choosing Delete test from the header menu opens the delete dialog', () => {
  stubDialogs()
  const p = props({ id: 12, status: 'archived', kind: 'page' })
  mocks.hook.mockReturnValue(p.test)
  render(<ResultsRoute id={12} surface={{ ...p.surface, canReadResults: true }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Actions for Headline' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete test' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
})


test('stopped restart retains its settled label while pending disables the action', () => {
  const p = props({ id: 12, status: 'stopped' }, { preflightPending: true })
  mocks.hook.mockReturnValue(p.test)
  render(<ResultsRoute id={12} surface={p.surface} />)
  const restart = screen.getByRole('button', { name: 'Start a new round' }) as HTMLButtonElement
  expect(restart.disabled).toBe(true)
  expect(restart.title).toBe('')
  expect(restart.textContent).toBe('Start a new round')
})

test.each([true, false])('localized make-content warning appears in the decided header only for managers (%s)', canManage => {
  const p = props({ status: 'decided', decision: { phase: 1, winnerArm: 'variantA' } }, {
    preflight: preflight([{ code: 'make-content-unsupported', ok: true, warning: true, detail: 'Landing page' }]),
  })
  mocks.hook.mockReturnValue(p.test)
  const { container } = render(<ResultsRoute id={12} surface={{ ...p.surface, canManage, canReadResults: true }} />)
  const warning = within(container.querySelector('header')!).queryByText("Landing page has more than one language, so Make it the content isn't available for it; you'll copy the winning version by hand.")
  expect(Boolean(warning)).toBe(canManage)
  if (canManage) expect(warning?.closest('.xp-ui-banner--warning')).toBeTruthy()
})
test.each(['Donation form', undefined, '', '   '])('reader title and crumb use response name %j with Test as fallback', name => {
  mocks.data = { ...(name !== undefined ? { experiment: { name, kind: 'block' as const, status: 'running' as const } } : {}), phases: [], snapshot: null }
  const p = props()
  render(<ResultsRoute id={12} surface={{ ...p.surface, canManage: false, canReadResults: true }} />)
  const title = name?.trim() || 'Test'
  expect(screen.getByRole('heading', { name: title, level: 1 })).toBeTruthy()
  expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByText(title)).toBeTruthy()
  expect(mocks.hook).not.toHaveBeenCalled()
})
test('manager title and crumb keep the document name when the response has a name', () => {
  mocks.data = { experiment: { name: 'Response name', kind: 'block', status: 'running' }, phases: [], snapshot: null }
  const p = props({ status: 'decided' })
  mocks.hook.mockReturnValue(p.test)
  render(<ResultsRoute id={12} surface={p.surface} />)
  expect(screen.getByRole('heading', { name: 'Headline', level: 1 })).toBeTruthy()
  expect(document.title).toBe('Headline · Tests')
  expect(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByText('Headline')).toBeTruthy()
  expect(screen.queryByText('Response name')).toBeNull()
})

test.each(['draft', 'stopped'] as const)('a %s results header has no goal reporting banner; results mention it once in Data quality', status => {
  const p = props({ id: 12, status }, { preflight: { ...preflight(), browserWritablePrimaryId: 1 } })
  mocks.hook.mockReturnValue(p.test)
  const { container } = render(<ResultsRoute id={12} surface={{ ...p.surface, canReadResults: true }} />)
  expect(container.querySelector('header')?.textContent).not.toContain("Visitors' browsers report this goal")
  expect(container.querySelector('.xp-ui-banner--warning')).toBeNull()
})
