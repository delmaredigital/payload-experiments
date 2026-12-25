// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { TestsSurfaceProps } from '../../../src/types/surface.js'
import { TestsSurface } from '../../../src/admin/surface/TestsSurface.js'
import { preflight, props as testProps } from './readiness/fixtures.js'

const hook = vi.hoisted(() => vi.fn())
vi.mock('@payloadcms/ui', () => ({ useStepNav: () => ({ setStepNav: () => {} }), useLocale: () => ({}), Link: (props: ComponentProps<'a'>) => <a {...props} /> }))
vi.mock('next/navigation.js', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('../../../src/testSurface/surface/useTestDocument.js', () => ({ useTestDocument: hook }))
vi.mock('../../../src/testSurface/surface/results/ResultsBody.js', () => ({ ResultsBody: ({ renderPage }: import('../../../src/testSurface/surface/results/ResultsBody.js').ResultsPageParts & { renderPage?: (parts: import('../../../src/testSurface/surface/results/ResultsBody.js').ResultsPageParts) => import('react').ReactNode }) => renderPage ? renderPage({ children: <p>Results body</p>, roundActions: {}, editOnPage: null, released: null }) : <p>Results body</p> }))
vi.mock('../../../src/testSurface/surface/readiness/parts.js', () => ({ readinessParts: {
  Banner: () => null, SaveStatus: () => null,
  sectionDone: () => ({ what: false, versions: false, win: false, who: true, length: false, advanced: true }),
} }))
beforeEach(() => {
  hook.mockReturnValue(testProps({ id: '123' }).test)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('/xp/pages?')
    ? { docs: [{ id: 2, title: 'Welcome', path: '/welcome', published: true, editorUrl: '/editor/2' }], hasNextPage: false }
    : { docs: [], totalDocs: 0 }))))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const props: TestsSurfaceProps = {
  route: 'home', id: '123', adminRoute: '/control', apiRoute: '/data', canManage: true, canReadResults: true,
  isAdmin: true, flagPoints: [], attributeKeys: {}, metricSources: [], admin: { descriptions: { setting: 'Site choices.' } },
  blockPageCollections: [{ slug: 'pages', label: 'Pages', editors: ['puck'] }],
}
test.each(['/control', '/'])('dispatches real home / new / test / results pages inside one shared main at %s', async adminRoute => {
  const root = adminRoute === '/' ? '' : adminRoute
  for (const [route, labels] of [
    ['home', ['Tests']], ['new', ['Tests', 'New test']], ['test', ['Tests', 'Headline']], ['results', ['Tests', 'Headline', 'Results']],
  ] as const) {
    const view = render(<TestsSurface {...props} adminRoute={adminRoute} route={route} />)
    await act(async () => {})
    const main = screen.getByRole('main')
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(main.classList.contains('xp-tests-main')).toBe(true)
    const header = main.previousElementSibling as HTMLElement
    expect(header.classList.contains('xp-tests-shell-header')).toBe(true)
    if (route === 'home') {
      expect(header.querySelector('.xp-tests-shell-top')).toBeNull()
      expect(await within(main).findByText('Create a test to learn what works.')).toBeTruthy()
      expect(within(header).getByRole('link', { name: 'Goals' }).getAttribute('href')).toBe(`${root}/collections/xp-metrics`)
    } else {
      const crumbs = within(header).getByRole('navigation', { name: 'Breadcrumb' })
      expect(within(crumbs).getAllByRole('listitem').map(item => item.textContent?.replace('›', ''))).toEqual(labels)
      expect(within(crumbs).getByText(labels[labels.length - 1]!).getAttribute('aria-current')).toBe('page')
      expect(within(crumbs).getByRole('link', { name: 'Tests' }).getAttribute('href')).toBe(`${root}/collections/xp-experiments`)
      if (route === 'new') {
        expect(within(main).queryByText('What do you want to test?')).toBeNull()
        expect(within(main).getAllByText('A block on a page')).toHaveLength(1)
        expect((await within(main).findByRole('link', { name: /Welcome/ })).getAttribute('href')).toBe('/editor/2')
      } else {
        if (route === 'test') expect(within(main).getByLabelText('Test name')).toBeTruthy()
        else expect(within(main).queryByLabelText('Test name')).toBeNull()
        expect(hook).toHaveBeenCalledWith('123', { apiRoute: '/data', contentLocale: undefined, ...(route === 'test' ? { enabled: true, onDocument: undefined, onPreflight: undefined, requestPreflight: undefined } : {}) })
        if (route === 'results') expect(within(main).getByText('Results body')).toBeTruthy()
        else expect(within(main).getByRole('region', { name: /What you're testing/ })).toBeTruthy()
      }
    }
    expect(within(header).getByRole('heading', { level: 1, name: route === 'home' ? 'Tests' : route === 'new' ? 'New test' : 'Headline' })).toBeTruthy()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    if (route !== 'home') expect(within(header).getByRole('link', { name: 'Back to admin' }).getAttribute('href')).toBe(adminRoute)
    view.unmount()
  }
})

test('results-only readers retain the shared main and an unlinked Tests breadcrumb', () => {
  render(<TestsSurface {...props} route="results" canManage={false} />)
  expect(screen.getAllByRole('main')).toHaveLength(1)
  expect(within(screen.getByRole('main')).getByText('Results body')).toBeTruthy()
  expect(screen.queryByRole('link', { name: 'Tests' })).toBeNull()
  expect(screen.getByText('Tests').hasAttribute('href')).toBe(false)
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Test')
  expect(hook).not.toHaveBeenCalled()
})

test('the test page header shows the pausing manager from preflight', () => {
  const pausedAt = '2026-12-12T15:00:00.000Z'
  const p = testProps({ status: 'paused', pausedAt }, { preflight: { ...preflight(), pauseAttribution: { name: 'Morgan Lee', pausedAt } } })
  hook.mockReturnValue(p.test)
  render(<TestsSurface {...props} route="test" />)
  expect(screen.getByText('Paused by Morgan Lee on Dec 12').closest('header')).toBeTruthy()
})

test.each(['test', 'results'] as const)('%s shows one title bar, never a stand-in "Test", until the test name loads, and resets for another test', async route => {
  const titleBars = () => view.container.querySelectorAll('.xp-tests-shell-title > .xp-ui-skeleton-bar--display')
  hook.mockReturnValue(testProps({}, { doc: null, loadState: 'loading' }).test)
  const view = render(<TestsSurface {...props} route={route} />)
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  expect(titleBars()).toHaveLength(1)
  expect(screen.queryByText('Test')).toBeNull()
  hook.mockReturnValue(testProps({ name: 'Loaded name' }).test)
  view.rerender(<TestsSurface {...props} route={route} />)
  await act(async () => {})
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Loaded name')
  expect(titleBars()).toHaveLength(0)
  hook.mockReturnValue(testProps({}, { doc: null, loadState: 'loading' }).test)
  view.rerender(<TestsSurface {...props} route={route} id="another" />)
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  expect(titleBars()).toHaveLength(1)
})

test('new test keeps one shell title through every wizard step with h2 step headings', async () => {
  const view = render(<TestsSurface {...props} route="new" flagPoints={[{ id: 'choice', label: 'Site choice', params: {}, defaultParams: {}, effectiveDefaults: {} }]} />)
  const check = (step: string) => {
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('New test')
    expect(screen.getByRole('heading', { level: 2, name: step })).toBeTruthy()
  }
  check('What do you want to test?')
  fireEvent.click(screen.getByRole('button', { name: /A block on a page/ }))
  check('A block on a page')
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  fireEvent.click(screen.getByRole('button', { name: /A setting/ }))
  check('Which setting do you want to test?')
  fireEvent.click(screen.getByRole('radio', { name: 'Site choice' }))
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  check('What will you call this test?')
  view.unmount()
})
