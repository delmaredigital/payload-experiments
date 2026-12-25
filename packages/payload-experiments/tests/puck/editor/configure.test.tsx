// @vitest-environment jsdom
import '../../_helpers/popover.js'
import { changeField, openSelect } from '../../_helpers/select.js'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
vi.hoisted(() => { vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }) })
import { Puck, useGetPuck, type Config, type Data } from '@puckeditor/core'
import { ConfigureTestDrawer } from '../../../src/puck/editor/ConfigureTestDrawer.js'
import { createExperimentSlotEditor } from '../../../src/puck/editor/ExperimentSlotEditor.js'
import type { SurfaceProps } from '../../../src/testSurface/surface/contracts.js'
import { doc as base, preflight } from '../../admin/surface/readiness/fixtures.js'
import { fixture, phaseFor } from '../../admin/results/fixtures.js'
import type { TestDocument } from '../../../src/testSurface/surface/testDocument.model.js'

const surface: Omit<SurfaceProps, 'apiRoute' | 'adminRoute'> = { canManage: true, canReadResults: true, isAdmin: true, flagPoints: [],
  attributeKeys: { country: { type: 'string' } }, metricSources: [] }
const block = (id = 'test-block') => ({ type: 'ExperimentSlot', props: { id, experiment: { id: base.id, slug: base.slug }, control: [], variantA: [], variantB: [], variantC: [] } })
const snapshot = fixture('T7'), phase = phaseFor(snapshot)
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let saved: TestDocument
let startRefusal = ''
let read!: ReturnType<typeof useGetPuck>
let actions: unknown[]
function setup(status: TestDocument['status'] = 'draft', context = surface, content: Data['content'] = [block()]) {
  saved = { ...base, status, updatedAt: '2026-11-12T10:00:00Z', ...(status === 'decided' ? { decision: { phase: phase.phase, winnerArm: 'variantA' } } : {}) }
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/xp/editor-surface')) return response(context)
    if (url.includes('/xp-experiments?')) return response({ docs: [saved] })
    if (url.endsWith('/start')) {
      if (startRefusal) return response({ errors: [{ code: 'invalid-status', message: startRefusal }] }, 400)
      saved = { ...saved, status: 'running' }; return response({ doc: saved, revision: 1 })
    }
    if (url.endsWith('/stop')) { saved = { ...saved, status: 'stopped' }; return response({ doc: saved, revision: 1 }) }
    if (url.endsWith('/decide')) { saved = { ...saved, status: 'decided', decision: { phase: phase.phase, winnerArm: 'variantA' } }; return response({ doc: saved, revision: 1 }) }
    if (init?.method === 'PATCH') { saved = { ...saved, ...JSON.parse(String(init.body)), updatedAt: '2026-11-12T10:01:00Z' }; return response({ doc: saved }) }
    if (url.includes('/xp-experiments/')) return response(saved)
    if (url.endsWith('/preflight')) return context.canManage ? response(preflight()) : response({}, 403)
    if (url.includes('/results')) return response(saved.status === 'draft' ? { experiment: { name: saved.name, kind: saved.kind, status: saved.status }, phases: [], snapshot: null, series: [] } : { experiment: { name: saved.name, kind: saved.kind, status: saved.status }, phases: [phase], snapshot, series: [] })
    if (url.includes('/summary?')) return response({ [saved.id]: { exposures: 100 } })
    if (url.includes('/xp-metrics')) return response({ docs: [{ id: 1, name: 'Registrations', source: 'registration' }, { id: 2, name: 'Lessons', source: 'lessons' }, { id: 3, name: 'Donations', source: 'donations' }] })
    if (url.endsWith('/click-keys')) return response({ keys: [] })
    throw new Error(`Unrouted ${url}`)
  })
  vi.stubGlobal('fetch', fetcher)
  const config: Config = { components: { ExperimentSlot: createExperimentSlotEditor({ routes: { api: '/api', admin: '/manage' } }), Text: { render: () => <p>Content</p> } } }
  function Probe() { read = useGetPuck(); return null }
  actions = []
  const editor = <Puck config={config} data={{ root: { props: {} }, content }} iframe={{ enabled: false }}
    onAction={action => { if (action.type === 'setUi' && 'itemSelector' in action.ui) actions.push(action.ui.itemSelector) }}>
    <Puck.Preview /><div data-testid="fields"><Puck.Fields /></div><Probe />
  </Puck>
  render(editor)
  return fetcher
}
beforeEach(() => {
  vi.stubGlobal('PointerEvent', MouseEvent)
  startRefusal = ''
  // Puck's body capture listener hit-tests even idle pointer moves. jsdom has no layout.
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [] })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(async () => { cleanup(); await act(async () => {}); vi.unstubAllGlobals(); vi.restoreAllMocks() })
async function open(from: 'chrome' | 'sidebar' = 'chrome') {
  const heading = (await screen.findAllByRole('heading', { name: base.name }))[0]!
  fireEvent.click(heading)
  const area = screen.getByTestId('fields')
  const trigger = await within(area).findByRole('button', { name: 'Configure test' })
  trigger.focus()
  fireEvent.click(trigger)
  const drawer = await screen.findByRole('dialog')
  return { trigger, drawer }
}

function confirmationPanel(drawer: HTMLElement) {
  expect(screen.getAllByRole('dialog', { hidden: true })).toEqual([drawer])
  expect(drawer.querySelector('.xp-ui-drawer-body')?.hasAttribute('inert')).toBe(true)
  expect(drawer.querySelector('.xp-ui-dialog-header')?.hasAttribute('inert')).toBe(true)
  return within(drawer.querySelector<HTMLElement>('.xp-ui-drawer-footer')!).getByRole('alertdialog', { name: /.+/ })
}

test.each(['Pause', 'Stop', 'Add a goal'])('%s confirms in the drawer and Escape returns to the action', async name => {
  setup('running')
  const { drawer } = await open()
  const action = await within(drawer).findByRole('button', { name })
  fireEvent.click(action)
  const panel = confirmationPanel(drawer)
  expect(panel.contains(document.activeElement)).toBe(true)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.getByRole('dialog')).toBe(drawer)
  expect(drawer.querySelector('[inert]')).toBeNull()
  expect(document.activeElement).toBe(action)
})

test.each(['sidebar'] as const)('opens from %s, provides the shared setup, and opens navigation in a new tab', async from => {
  setup()
  const { drawer } = await open(from)
  await within(drawer).findByLabelText('Test name')
  // The note carries its own gap above the column headers (Puck resets paragraph margins).
  expect(within(drawer).getByText('Edit version content on the canvas.').classList.contains('xp-versions-note')).toBe(true)
  for (const label of ["What you're testing", "Versions", "What counts as a win", "Who takes part (optional)", "How long"]) {
    // The same named sections/rail used by the admin mount.
    expect(drawer.textContent).toContain(label)
  }
  expect(within(drawer).getByRole('link', { name: 'Open in a new tab' }).getAttribute('href')).toBe(`/manage/experiments/${base.id}`)
  const goals = within(drawer).getByRole('link', { name: 'Manage goals' })
  fireEvent.click(goals)
  expect(goals.getAttribute('target')).toBe('_blank')
  expect(goals.getAttribute('rel')).toBe('noopener noreferrer')
  expect(within(drawer).queryByRole('link', { name: 'Back to admin' })).toBeNull()
})

test.each(['sidebar'].flatMap(from => ['Escape', 'Close', 'backdrop'].map(how => ({ from: from as 'chrome' | 'sidebar', how }))))('$from closes with $how and restores focus', async ({ from, how }) => {
  setup()
  const { trigger, drawer } = await open(from)
  if (how === 'Escape') fireEvent.keyDown(drawer, { key: 'Escape' })
  else if (how === 'Close') fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
  else { fireEvent.pointerDown(drawer, { clientX: -10, clientY: -10 }); fireEvent.pointerUp(drawer, { clientX: -10, clientY: -10 }); fireEvent.click(drawer, { clientX: -10, clientY: -10 }) }
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(document.activeElement).toBe(trigger)
})

test.each(['draft', 'running', 'stopped', 'decided'] as const)('renders the shared %s test surface', async status => {
  setup(status)
  const { drawer } = await open()
  await within(drawer).findByLabelText('Test name')
  expect(drawer.querySelector('.xp-test-readiness-bar')).toBeTruthy()
  expect(drawer.querySelector('#section-win')).toBeTruthy()
  expect(drawer.querySelector('#section-who')).toBeTruthy()
  expect(drawer.querySelector('#section-length')).toBeTruthy()
  if (status === 'draft') expect(within(drawer).getByRole('button', { name: 'Start' })).toBeTruthy()
  if (status === 'running') expect(within(drawer).getByRole('button', { name: 'Stop' })).toBeTruthy()
  if (status === 'stopped') expect(within(drawer).getByRole('button', { name: 'Start a new round' })).toBeTruthy()
  if (status === 'decided') expect(within(drawer).getByRole('button', { name: 'Make it the content' })).toBeTruthy()
  if (status !== 'draft') await within(drawer).findByRole('table', { name: 'Registrations' })
})

test('results-only permissions use the admin reader surface with no management requests or actions', async () => {
  const fetcher = setup('running', { ...surface, canManage: false })
  const { drawer } = await open()
  await within(drawer).findByRole('table', { name: 'Registrations' })
  expect(within(drawer).queryByLabelText('Test name')).toBeNull()
  expect(within(drawer).getByRole('link', { name: 'Open in a new tab' }).getAttribute('href')).toBe(`/manage/experiments/${base.id}/results`)
  for (const action of ['Start', 'Stop', 'Decide', 'Recompute']) expect(within(drawer).queryByRole('button', { name: action })).toBeNull()
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH' || init?.method === 'POST')).toEqual([])
})

test('Start and Stop update all bound blocks without changing the page or reloading', async () => {
  const fetcher = setup('draft', surface, [block(), block('other-1')])
  const before = structuredClone(read().appState.data)
  const { drawer } = await open()
  const start = await within(drawer).findByRole('button', { name: 'Start' })
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(start)
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/start'))).toBe(false)
  fireEvent.click(within(confirmationPanel(drawer)).getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(document.querySelectorAll('.xp-slot-chrome .xp-ui-status--running')).toHaveLength(2))
  fireEvent.click(await within(drawer).findByRole('button', { name: 'Stop' }))
  const confirmation = confirmationPanel(drawer)
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Stop' }))
  await waitFor(() => expect(document.querySelectorAll('.xp-slot-chrome .xp-ui-status--stopped')).toHaveLength(2))
  expect(read().appState.data).toEqual(before)
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/start') || url.endsWith('/stop'))).toHaveLength(2)
})

test('a saved name updates the chrome; versions summarize canvas labels and edit shares only', async () => {
  setup()
  const { drawer } = await open()
  const name = await within(drawer).findByLabelText('Test name')
  changeField(name, { target: { value: 'New test title' } }); fireEvent.blur(name)
  await waitFor(() => expect(document.querySelector('.xp-slot-title')?.textContent).toBe('New test title'))
  expect(within(drawer).queryByLabelText('Variant A: Version label')).toBeNull()
  expect(within(drawer).queryByRole('button', { name: 'Add version' })).toBeNull()
  expect(within(drawer).queryByRole('button', { name: 'Remove version' })).toBeNull()
  expect(within(drawer).getByLabelText('Variant A: Share (%)')).toBeTruthy()
})

test('a start refusal displays the same server sentence without a custom page-save warning', async () => {
  setup()
  startRefusal = 'Publish this page before starting the test.'
  const { drawer } = await open()
  const start = await within(drawer).findByRole('button', { name: 'Start' })
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(start)
  const confirmation = within(confirmationPanel(drawer))
  fireEvent.click(confirmation.getByRole('button', { name: 'Start' }))
  expect(await confirmation.findByText(startRefusal)).toBeTruthy()
  expect(document.querySelector('.xp-slot-chrome .xp-ui-status--draft')).toBeTruthy()
})

test.each([false, true])('drawer clicks, keys and pointer events preserve real Puck selection (selected: %s)', async selected => {
  setup()
  if (selected) fireEvent.click(await screen.findByRole('heading', { name: base.name }))
  const { drawer } = await open()
  const before = read().appState.ui.itemSelector
  const name = await within(drawer).findByLabelText('Test name')
  actions.length = 0
  for (const target of [drawer, name, within(drawer).getByText('Edit version content on the canvas.')]) {
    fireEvent.pointerDown(target); fireEvent.pointerMove(target, { clientX: 100 }); fireEvent.pointerUp(target)
    fireEvent.click(target); fireEvent.keyDown(target, { key: 'ArrowRight' })
  }
  expect(actions).toEqual([])
  expect(read().appState.ui.itemSelector).toEqual(before)
  expect(read().appState.data.content).toEqual([block()])
})


test('Decide uses the shared confirmation and refreshes block status without a host reload', async () => {
  setup('running')
  const { drawer } = await open()
  fireEvent.click(await within(drawer).findByRole('button', { name: 'Decide' }))
  const confirmation = confirmationPanel(drawer)
  const decide = within(confirmation).getByRole('button', { name: 'Decide' })
  expect(decide.classList.contains('xp-ui-button--danger')).toBe(true)
  await waitFor(() => expect((decide as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(decide)
  await waitFor(() => expect(document.querySelector('.xp-slot-chrome .xp-ui-status--decided')).toBeTruthy())
  expect(screen.getAllByRole('dialog')).toEqual([drawer])
  expect(read().appState.data.content).toEqual([block()])
})


test('the drawer stays open while Start is in flight, then closes and the chrome shows the new status', async () => {
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  let finish!: (response: Response) => void
  fetcher.mockImplementation((url, init) => url.endsWith('/start') ? new Promise<Response>(resolve => { finish = resolve }) : original(url, init))
  const { drawer } = await open()
  const start = await within(drawer).findByRole('button', { name: 'Start' })
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(start)
  const panel = confirmationPanel(drawer)
  fireEvent.click(within(panel).getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  // The header is paused with the form, and the drawer's own close requests wait for the answer.
  expect(drawer.querySelector('.xp-ui-dialog-header')?.hasAttribute('inert')).toBe(true)
  fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
  fireEvent.keyDown(drawer, { key: 'Escape' })
  fireEvent.keyDown(within(panel).getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
  fireEvent.pointerDown(drawer, { clientX: -10, clientY: -10 }); fireEvent.pointerUp(drawer, { clientX: -10, clientY: -10 }); fireEvent.click(drawer, { clientX: -10, clientY: -10 })
  expect(screen.getByRole('dialog')).toBe(drawer)
  expect(drawer.contains(panel)).toBe(true)
  saved = { ...saved, status: 'running' }
  await act(async () => finish(response({ doc: saved, revision: 1 })))
  await waitFor(() => expect(document.querySelector('.xp-slot-chrome .xp-ui-status--running')).toBeTruthy())
  await waitFor(() => expect(drawer.querySelector('[inert]')).toBeNull())
  fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test('a delayed old editor read cannot overwrite Start from the panel', async () => {
  const fetcher = setup()
  const { drawer } = await open()
  const start = await within(drawer).findByRole('button', { name: 'Start' })
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false))
  let finish!: (response: Response) => void
  const stale = { ...saved }
  const original = fetcher.getMockImplementation()!
  let hold = true
  fetcher.mockImplementation((url, init) => {
    if (hold && url.includes('/xp-experiments/') && !init?.method) { hold = false; return new Promise<Response>(resolve => { finish = resolve }) }
    return original(url, init)
  })
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(start)
  fireEvent.click(within(confirmationPanel(drawer)).getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(document.querySelector('.xp-slot-chrome .xp-ui-status--running')).toBeTruthy())
  await act(async () => finish(response(stale)))
  expect(document.querySelector('.xp-slot-chrome .xp-ui-status--running')).toBeTruthy()
})


test('an empty draft loads full manager setup with zero host wiring and no results request', async () => {
  const fetcher = setup()
  const { drawer } = await open('sidebar')
  expect(await within(drawer).findByLabelText('Test name')).toBeTruthy()
  expect(within(drawer).getAllByText('Empty')).toHaveLength(2)
  expect(within(drawer).getByRole('button', { name: 'Start' })).toBeTruthy()
  expect(fetcher.mock.calls.some(([url]) => url.includes('/results'))).toBe(false)
  // Sidebar shares the canvas permissions; each drawer session rechecks them.
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/xp/editor-surface'))).toHaveLength(2)
})

test('Set up test shows live version content before and after a page save', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  window.history.replaceState({}, '', '/manage/puck/pages/7')
  try {
    const item = block()
    const fetcher = setup('draft', surface, [{ ...item, props: { ...item.props, experiment: null,
      control: [{ type: 'Text', props: { id: 'original-text' } }], variantA: [{ type: 'Text', props: { id: 'variant-text' } }],
    } }])
    const original = fetcher.getMockImplementation()!
    let placements: ReturnType<typeof preflight>['placements'] = []
    fetcher.mockImplementation(async (url, init) => {
      if (url.endsWith('/preflight')) return response({ ...preflight([{ code: 'no-placements', ok: placements.length > 0 }]), placements })
      if (init?.method === 'POST') { saved = { ...saved, ...JSON.parse(String(init.body)), id: 'just-created' }; return response({ doc: saved }) }
      return original(url, init)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Set up test' }))
    const drawer = within(await screen.findByRole('dialog'))
    // The section says what to do; the action bar points to it.
    await drawer.findByText('Save this page to put the test on it.')
    expect(within(drawer.getByRole('region', { name: 'Readiness' })).getByRole('link', { name: 'Fix 1 thing before you can start' })).toBeTruthy()
    expect(drawer.queryAllByText('Empty')).toHaveLength(0)
    expect(drawer.getAllByText('Content ready')).toHaveLength(2)
    expect((drawer.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true)

    placements = [{ collection: 'pages', id: 7, title: 'Page', ok: true, detail: 'Published', slots: { control: 1, variantA: 1, variantB: 0, variantC: 0 } }]
    now += 10_001
    fireEvent.focus(window)
    await waitFor(() => expect((drawer.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(false))
    expect(drawer.getAllByText('Content ready')).toHaveLength(2)

    act(() => {
      const state = read()
      const current = state.getItemById('test-block')!
      state.dispatch({ type: 'replace', destinationIndex: 0, destinationZone: 'root:default-zone',
        data: { ...current, props: { ...current.props, variantA: [], _visibility: { hidden: true } } },
      })
    })
    expect(within(drawer.getByRole('article', { name: 'Variant A' })).getByText('Empty')).toBeTruthy()
    expect(drawer.getAllByText('Content ready')).toHaveLength(1)
  } finally { window.history.replaceState({}, '', '/') }
})

test('Configure test agrees with the canvas when a saved empty version has unsaved content', async () => {
  window.history.replaceState({}, '', '/manage/puck/pages/7')
  try {
    const fetcher = setup()
    const original = fetcher.getMockImplementation()!
    const published = { collection: 'pages', id: 7, title: 'Page', ok: false, detail: 'Published',
      slots: { control: 1, variantA: 0, variantB: 0, variantC: 0 } }
    fetcher.mockImplementation(async (url, init) => url.endsWith('/preflight')
      ? response({ ...preflight([{ code: 'empty-slot', ok: false, detail: [{ ...published, missing: ['variantA'] }] }]), placements: [published] })
      : original(url, init))
    act(() => {
      const state = read()
      const item = state.getItemById('test-block')!
      state.dispatch({ type: 'replace', destinationIndex: 0, destinationZone: 'root:default-zone',
        data: { ...item, props: { ...item.props, control: [{ type: 'Text', props: { id: 'original-text' } }],
          variantA: [{ type: 'Text', props: { id: 'variant-text' } }] } },
      })
    })

    const { drawer } = await open('sidebar')
    const versions = within(await within(drawer).findByRole('region', { name: 'Versions' }))
    const variant = within(versions.getByRole('article', { name: 'Short headline' }))
    const readiness = within(within(drawer).getByRole('region', { name: 'Readiness' }))
    const guidance = 'Short headline has unsaved content. Save and publish the page.'
    expect(await versions.findByText(guidance)).toBeTruthy()
    expect(variant.getByText('Content ready')).toBeTruthy()
    expect(readiness.queryByText(guidance)).toBeNull()
    expect(readiness.getByRole('link', { name: 'Fix 1 thing before you can start' })).toBeTruthy()
    expect(within(drawer).queryAllByText(/Add content for/)).toHaveLength(0)
    expect((readiness.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true)
  } finally { window.history.replaceState({}, '', '/') }
})

test.each([401, 403, 500])('surface failure %s explains access or offers setup recovery and Retry', async status => {
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, init) => url.endsWith('/xp/editor-surface') ? Promise.resolve(response({}, status)) : original(url, init))
  const { drawer } = await open()
  expect(await within(drawer).findByText(status === 500 ? "Setup isn't available right now." : "You don't have access to this test.")).toBeTruthy()
  expect(within(drawer).queryByLabelText('Test name')).toBeNull()
  expect(within(drawer).getByRole('link', { name: 'Open in a new tab' }).getAttribute('href')).toBe(`/manage/experiments/${base.id}`)
  if (status === 500) {
    expect(within(drawer).getByRole('link', { name: 'Open in a new tab' }).className).toContain('xp-ui-button--primary')
    fetcher.mockImplementation(original)
    fireEvent.click(within(drawer).getByRole('button', { name: 'Retry' }))
    expect(await within(drawer).findByLabelText('Test name')).toBeTruthy()
  }
})

test('panel leaves the editor goal query untouched', async () => {
  window.history.replaceState({}, '', '/editor?goal=2')
  const fetcher = setup()
  const { drawer } = await open()
  await within(drawer).findByRole('combobox', { name: 'Main goal' })
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.includes('/xp-metrics'))).toBe(true))
  await act(async () => {})
  expect(window.location.search).toBe('?goal=2')
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
  window.history.replaceState({}, '', '/')
})

test('a name save preserves loaded results, while a phase or status transition reloads them', async () => {
  const fetcher = setup('running')
  const { drawer } = await open()
  await within(drawer).findByRole('table', { name: 'Registrations' })
  const before = fetcher.mock.calls.filter(([url]) => url.includes('/results')).length
  const name = within(drawer).getByLabelText('Test name')
  changeField(name, { target: { value: 'Renamed' } }); fireEvent.blur(name)
  await waitFor(() => expect(document.querySelector('.xp-slot-title')?.textContent).toBe('Renamed'))
  expect(fetcher.mock.calls.filter(([url]) => url.includes('/results'))).toHaveLength(before)
  fireEvent.click(within(drawer).getByRole('button', { name: 'Stop' }))
  const confirmation = confirmationPanel(drawer)
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Stop' }))
  await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url.includes('/results')).length).toBeGreaterThan(before))
})

test('selecting text inside and releasing on the backdrop keeps the panel open', async () => {
  setup()
  const { drawer } = await open()
  const name = await within(drawer).findByLabelText('Test name')
  fireEvent.pointerDown(name, { clientX: 10, clientY: 10 })
  fireEvent.pointerUp(drawer, { clientX: -10, clientY: -10 })
  fireEvent.click(drawer, { clientX: -10, clientY: -10 })
  expect(screen.getByRole('dialog')).toBe(drawer)
  fireEvent.pointerDown(drawer, { clientX: -10, clientY: -10 })
  fireEvent.pointerUp(name, { clientX: 10, clientY: 10 })
  fireEvent.click(drawer, { clientX: -10, clientY: -10 })
  expect(screen.getByRole('dialog')).toBe(drawer)
})

test('concurrent panel mounts share one pending setup read and show quiet loading', async () => {
  let finish!: (response: Response) => void
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
  vi.stubGlobal('fetch', fetcher)
  const routes = { api: '/session-api', admin: '/manage' }
  render(<><ConfigureTestDrawer id="one" routes={routes} onClose={vi.fn()} /><ConfigureTestDrawer id="two" routes={routes} onClose={vi.fn()} /></>)
  expect(screen.getAllByRole('status').every(node => node.textContent === 'Loading test…')).toBe(true)
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('/session-api/xp/editor-surface', { credentials: 'include', cache: 'no-store' })
  await act(async () => finish(response({}, 403)))
  expect(screen.getAllByText("You don't have access to this test.")).toHaveLength(2)
})

test('setup reads share the response body as well as the headers', async () => {
  let finish!: (data: unknown) => void
  const fetcher = vi.fn(async () => ({ ok: true, status: 200,
    json: () => new Promise(resolve => { finish = resolve }),
  }))
  vi.stubGlobal('fetch', fetcher)
  const routes = { api: '/slow-body', admin: '/manage' }
  const one = <ConfigureTestDrawer id="one" routes={routes} onClose={vi.fn()} />
  const view = render(one)
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  view.rerender(<>{one}<ConfigureTestDrawer id="two" routes={routes} onClose={vi.fn()} /></>)
  expect(fetcher).toHaveBeenCalledOnce()
  // A malformed completed body takes the same ordinary recovery path in both mounts.
  await act(async () => finish({}))
  expect(screen.getAllByText("Setup isn't available right now.")).toHaveLength(2)
  view.unmount()
  render(one)
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  await act(async () => finish({}))
})

test('unsaved page guidance appears in chrome, sidebar and section (the footer points to it), then refreshes after save and publish on focus', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  window.history.replaceState({}, '', '/manage/puck/pages/7')
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  let placements: ReturnType<typeof preflight>['placements'] = []
  fetcher.mockImplementation(async (url, init) => url.endsWith('/preflight')
    ? response({ ...preflight([{ code: 'no-placements', ok: placements.length > 0 }]), placements }) : original(url, init))
  try {
    const { drawer } = await open()
    const save = 'Save this page to put the test on it.'
    await waitFor(() => expect(screen.getAllByText(save).length).toBe(3))
    expect((within(drawer).getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true)
    placements = [{ collection: 'pages', id: 7, title: 'Page', ok: true, detail: 'Draft' }]
    now += 10_001
    fireEvent.focus(window)
    const publish = 'Publish this page to start the test.'
    await waitFor(() => expect(screen.getAllByText(publish).length).toBe(3))
    placements = [{ ...placements[0]!, detail: 'Published' }]
    // Focus refreshes are debounced by the shared document reader.
    await new Promise(resolve => setTimeout(resolve, 110))
    now += 10_001
    fireEvent.focus(window)
    await waitFor(() => expect(screen.queryAllByText(publish)).toHaveLength(0))
    await waitFor(() => expect((within(drawer).getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    placements = [{ ...placements[0]!, detail: 'Draft' }]
    now += 10_001
    const reopened = await open()
    await within(reopened.drawer).findByLabelText('Test name')
    await waitFor(() => expect(screen.getAllByText(publish)).toHaveLength(3))
  } finally { window.history.replaceState({}, '', '/') }
})

test('creating from an unbound four-version block carries every version with an even split', async () => {
  const fetcher = setup()
  await screen.findByRole('heading', { name: base.name })
  const contents = ['control', 'variantA', 'variantB', 'variantC'] as const
  await act(async () => {
    const state = read()
    const current = state.getItemById('test-block')!
    state.dispatch({ type: 'replace', destinationIndex: 0, destinationZone: 'root:default-zone', data: { ...current,
      props: { ...current.props, experiment: null, ...Object.fromEntries(contents.map(slot => [slot, []])) } } })
  })
  // A slot can contain nested data even if the preview config does not render that component.
  await act(async () => {
    const current = read().getItemById('test-block')!
    read().dispatch({ type: 'replace', destinationIndex: 0, destinationZone: 'root:default-zone', data: { ...current,
      props: { ...current.props, ...Object.fromEntries(contents.map(slot => [slot, [{ type: 'ExperimentSlot', props: block(`nested-${slot}`).props }]])) } } })
  })
  const original = fetcher.getMockImplementation()!
  let posted: { arms: Array<{ key: string; label: string; weight: number }> } | undefined
  fetcher.mockImplementation(async (url, init) => {
    if (url.includes('/xp-experiments?')) return response({ docs: [] })
    if (init?.method === 'POST') { posted = JSON.parse(String(init.body)); return response({ doc: { id: 'created', slug: 'created' } }) }
    return original(url, init)
  })
  const chrome = document.querySelector('.xp-slot-chrome') as HTMLElement
  fireEvent.click(within(chrome).getByRole('button', { name: 'Set up test' }))
  await waitFor(() => expect(posted?.arms.map(arm => arm.weight)).toEqual([25, 25, 25, 25]))
  expect(posted?.arms.map(arm => arm.label)).toEqual(['Original', 'Variant A', 'Variant B', 'Variant C'])
})

test('failed placement discovery keeps its failure guidance and never pretends the page needs saving', async () => {
  window.history.replaceState({}, '', '/manage/puck/pages/7')
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation(async (url, init) => url.endsWith('/preflight')
    ? response(preflight([{ code: 'no-placements', ok: false, detail: 'placements-failed' }])) : original(url, init))
  try {
    const { drawer } = await open()
    await within(drawer).findByLabelText('Test name')
    expect(screen.queryByText('Save this page to put the test on it.')).toBeNull()
    // A failed read is said once, in the action bar beside its Try again.
    expect(within(drawer).getAllByText("Couldn't check where this test is used. Try again.")).toHaveLength(1)
    expect(within(within(drawer).getByRole('region', { name: 'Readiness' })).getByText("Couldn't check where this test is used. Try again.")).toBeTruthy()
    expect((within(drawer).getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true)
  } finally { window.history.replaceState({}, '', '/') }
})
test('drawer uses danger marks for blockers and renders a named outside-goal warning only once', async () => {
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  const message = 'Heads up: the click goal “Sign up” is outside this test’s block, so every version shows the same button. The test can still start.'
  fetcher.mockImplementation(async (url, init) => url.endsWith('/preflight')
    ? response({ ...preflight([{ code: 'no-primary-metric', ok: false }]), goalNotes: [{ metricId: 1, message }, { metricId: 1, message }] }) : original(url, init))
  const { drawer } = await open()
  await within(drawer).findByLabelText('Test name')
  expect(drawer.querySelector('#section-win')?.classList.contains('xp-ui-section--blocked')).toBe(true)
  expect(drawer.querySelector('#section-what .xp-ui-section-complete')).toBeNull()
  expect(within(drawer).getAllByText(message)).toHaveLength(1)
  expect(drawer.querySelector('.xp-readiness__warning')?.textContent).toContain(message)
})

test('the real editor drawer uses one other-goal list and moves a role exclusively in its PATCH', async () => {
  const fetcher = setup()
  const { drawer } = await open('sidebar')
  const win = within(await within(drawer).findByRole('region', { name: 'What counts as a win' }))
  const other = win.getByText('Other goals · 2').closest('details')!
  expect(other.open).toBe(true)
  expect(within(other).getAllByRole('combobox')).toHaveLength(2)
  expect(win.queryByRole('checkbox')).toBeNull()
  expect(win.getByRole('combobox', { name: 'Main goal' }).closest('.xp-ui-combobox-wrap')).toBeTruthy()
  changeField(await within(other).findByRole('combobox', { name: 'Lessons' }), { target: { value: 'guardrails' } })
  await waitFor(() => expect(saved.metrics).toEqual({ primary: 1, guardrails: [3, 2], secondary: [] }))
  const patch = fetcher.mock.calls.find(([, init]) => init?.method === 'PATCH')![1]!
  expect(JSON.parse(String(patch.body))).toEqual({ metrics: { primary: 1, guardrails: [3, 2], secondary: [] } })
})


// Puck stops `pointerdown` on its way into the drawer, so the list cannot rely on it to
// keep focus. jsdom does not move focus on a press; this follows the browser's order.
function press(target: HTMLElement) {
  fireEvent.pointerDown(target)
  if (fireEvent.mouseDown(target)) act(() => { (document.activeElement as HTMLElement | null)?.blur() })
  fireEvent.pointerUp(target)
  fireEvent.mouseUp(target)
  // A closed list stays in the page, hidden, where a mouse cannot reach it.
  if (!target.closest('[hidden]')) fireEvent.click(target)
}
test('a mouse press on a goal selects it in the real editor drawer', async () => {
  setup()
  const { drawer } = await open()
  const goal = await within(drawer).findByRole('combobox', { name: 'Main goal' })
  await waitFor(() => expect((goal as HTMLButtonElement).disabled).toBe(false))
  goal.focus()
  fireEvent.click(goal)
  press(within(screen.getByRole('listbox')).getByRole('option', { name: 'Donations' }))
  await waitFor(() => expect(goal.textContent).toContain('Donations'))
  expect(document.activeElement).toBe(goal)
  await waitFor(() => expect(saved.metrics?.primary).toBe(3))
})
test('a detached drawer preserves the localized editor preflight scope', async () => {
  const fetcher = vi.fn(async (url: string) => response(url.endsWith('/xp/editor-surface') ? surface : url.includes('/preflight') ? preflight() : base))
  vi.stubGlobal('fetch', fetcher)
  render(<ConfigureTestDrawer id={base.id} routes={{ api: '/api', admin: '/manage', contentLocale: 'fr' }} onClose={() => {}} />)
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith(`/api/xp/experiments/${base.id}/preflight?locale=fr`, expect.objectContaining({ cache: 'no-store' })))
})
