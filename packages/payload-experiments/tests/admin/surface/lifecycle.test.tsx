// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { TestsHome } from '../../../src/admin/surface/TestsHome.js'
import { TestPage } from '../../../src/admin/surface/test/TestPage.js'
import { ResultsRoute } from '../../../src/admin/surface/ResultsRoute.js'
import { QuickTestActions } from '../../../src/puck/editor/QuickTestActions.js'
import { ACTIONS_COPY, archiveCopy } from '../../../src/testSurface/copy/actions.js'
import { METRICS_COPY } from '../../../src/testSurface/copy/metrics.js'
import { DELETE_TEST } from '../../../src/testSurface/copy/testPage.js'
import { API_MESSAGES, LOCKED_MESSAGES } from '../../../src/testSurface/copy/common.js'
import { fixture, phaseFor } from '../results/fixtures.js'
import { preflight, props } from './readiness/fixtures.js'

const hook = vi.hoisted(() => vi.fn())
vi.mock('../../../src/testSurface/surface/useTestDocument.js', () => ({ useTestDocument: hook }))
vi.mock('@payloadcms/ui', async () => (await import('../_helpers/payloadUiMock.js')).payloadUiMock())
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals() })

const states = [
  { state: 'draft', primary: 'Continue setup', actions: ['Start', 'Delete test'], menu: ['Delete test'] },
  { state: 'ready', primary: 'Start', actions: ['Start', 'Delete test'], menu: ['Delete test'] },
  { state: 'running', primary: 'View results', actions: ['Decide', 'Pause', 'Add a goal', 'Let more people in', 'Stop'], menu: ['Decide', 'Pause', 'Add a goal', 'Let more people in', 'Stop'] },
  { state: 'paused', primary: 'View results', actions: ['Resume', 'Decide', 'Add a goal', 'Stop'], menu: ['Resume', 'Decide', 'Add a goal', 'Stop'] },
  { state: 'scheduled', primary: 'Open', actions: ['Cancel schedule'], menu: ['Cancel schedule'] },
  { state: 'stopped', primary: 'View results', actions: ['Start a new round', 'Decide', 'Archive'], menu: ['Start a new round', 'Decide', 'Archive'] },
  { state: 'decided', primary: 'View results', actions: ['Make it the content', 'Discard winner'], menu: ['Make it the content', 'Discard winner'] },
  { state: 'archived', primary: 'View results', actions: ['Delete test'], menu: ['Delete test'] },
] as const
const labels = new Set<string>(states.flatMap(row => [...row.actions]))
const archivedGroup = () => screen.getByRole('heading', { name: /^Archived/ }).closest('details')!
function setup(state: typeof states[number]['state']) {
  const status = state === 'ready' ? 'draft' : state === 'scheduled' ? 'running' : state
  const phase = phaseFor(fixture('T4'))
  const p = props({ status, name: 'Registration donation ask', phase: status === 'draft' ? 0 : phase.phase,
    ...(state === 'scheduled' ? { startedAt: '2099-12-18T14:00:00Z', schedule: { timeZone: 'America/New_York' } } : {}),
    arms: props().test.doc!.arms.map(arm => arm.key === 'control' ? { ...arm, label: 'Control' } : arm),
    decision: status === 'decided' ? { winnerArm: 'variantA' } : undefined }, {
    preflight: state === 'draft' ? preflight([{ code: 'no-primary-metric', ok: false }]) : preflight(),
  })
  const doc = p.test.doc!
  hook.mockReturnValue(p.test)
  let saved = doc
  const fetcher = vi.fn(async (url: string, _options?: RequestInit) => {
    if (url.includes('/summary?')) return Response.json({ [doc.id]: { ready: state !== 'draft' } })
    if (url.includes('/xp-experiments?')) return Response.json({ docs: [saved] })
    if (url.includes('/xp-experiments/')) return Response.json(saved)
    if (url.includes('/preflight')) return Response.json(p.test.preflight)
    if (url.includes('/results')) return Response.json({ phases: status === 'draft' ? [] : [phase], snapshot: null })
    throw new Error('Unexpected test request')
  })
  vi.stubGlobal('fetch', fetcher)
  return { test: p.test, doc, fetcher, setSaved: (next: typeof saved) => { saved = next },
    surface: { ...p.surface, canReadResults: true } }
}

test.each(states)('$state exposes the lifecycle on setup, results and the row menu', async row => {
  const { doc, surface } = setup(row.state)
  for (const view of [<TestPage id={doc.id} surface={surface} />, <ResultsRoute id={doc.id} surface={surface} />]) {
    const rendered = render(view)
    if (view.type === ResultsRoute) {
      // The header and results arrive together after one skeleton, so read the header once it has loaded.
      await waitFor(() => expect(rendered.container.querySelector('[data-skeleton]')).toBeNull())
      const header = within(rendered.container.querySelector<HTMLElement>('.xp-tests-shell-header')!)
      // The results header shows at most one action; every other one is in its "…" menu.
      const visible = () => header.getAllByRole('button').map(button => button.textContent).filter(name => name != null && labels.has(name))
      await waitFor(() => expect(visible().length).toBeLessThanOrEqual(1))
      const menu = header.queryByRole('button', { name: `Actions for ${doc.name}` })
      if (menu) fireEvent.click(menu)
      const items = menu ? header.getAllByRole('menuitem').map(item => item.getAttribute('aria-label')) : []
      expect([...visible(), ...items].sort()).toEqual([...row.actions].sort())
      if (menu) fireEvent.keyDown(header.getAllByRole('menuitem')[0]!, { key: 'Escape' })
    }
    if (view.type === TestPage) {
      const bar = within(screen.getByRole('region', { name: 'Readiness' }))
      expect(bar.queryAllByRole('button').map(button => button.textContent).filter(name => name != null && labels.has(name))).toEqual(row.actions.filter(name => name !== 'Delete test'))
      const editable = ['draft', 'ready', 'stopped'].includes(row.state)
      const versions = within(rendered.container.querySelector<HTMLElement>('#section-versions')!)
      for (const label of ['Add a version', 'Add a holdout', 'Split evenly', 'Remove version']) {
        expect(Boolean(versions.queryByRole('button', { name: label }))).toBe(editable)
      }
      expect(versions.getByRole('article', { name: 'Control' })).toBeTruthy()
      const notices = [...rendered.container.querySelectorAll('.xp-section-lock')]
      const goalNotice = row.state === 'running' || row.state === 'paused'
      expect(notices.map(notice => notice.closest('[id^="section-"]')?.id)).toEqual(
        editable ? [] : goalNotice ? [undefined, 'section-win'] : [undefined],
      )
      const pageNote = { running: 'Most settings are locked while the test is running. Stop the test to change them.',
        paused: 'Most settings are locked while the test is paused. Stop the test to change them.',
        scheduled: 'Cancel the schedule to change these settings.', decided: 'Only the name and the reason for testing can change after the decision.',
        archived: LOCKED_MESSAGES.archived }[row.state as string]
      if (!editable) expect(notices.map(notice => notice.textContent)).toEqual([pageNote, ...(goalNotice ? [LOCKED_MESSAGES.runningMetrics] : [])])
    }
    if (row.state === 'draft') expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true)
    if (row.state === 'stopped' && view.type === TestPage) {
      // The bar carries no help line under Archive, so it lines up with its neighbors.
      const archive = screen.getByRole('button', { name: 'Archive' })
      expect(archive.getAttribute('aria-describedby')).toBeNull()
      expect(within(screen.getByRole('region', { name: 'Readiness' })).queryByText(DELETE_TEST.archiveFirst)).toBeNull()
    }
    rendered.unmount()
  }
  render(<TestsHome {...surface} />)
  await screen.findByText(doc.name)
  if (row.state === 'archived') archivedGroup().open = true
  const card = within(screen.getByRole('article'))
  expect(card.getByRole(row.state === 'ready' ? 'button' : 'link', { name: row.primary })).toBeTruthy()
  expect(card.queryByRole('button', { name: 'Delete test' })).toBeNull()
  fireEvent.click(card.getByRole('button', { name: `Actions for ${doc.name}` }))
  expect(card.getAllByRole('menuitem').map(item => item.getAttribute('aria-label'))).toEqual(row.menu)
  if (row.state === 'stopped') {
    const archive = card.getByRole('menuitem', { name: 'Archive' })
    expect(archive.querySelector('span[id]')?.textContent).toBe(DELETE_TEST.archiveFirst)
  }
})

test('canceling a scheduled restart shows Stopped and opens the previous round results', async () => {
  const { doc, test: editor, surface, fetcher, setSaved } = setup('scheduled')
  const snapshot = fixture('T4-stopped')
  const previous = { ...phaseFor(snapshot), endedAt: snapshot.window.to }
  const scheduled = { ...doc, phase: previous.phase + 1 }
  const stopped = { ...doc, status: 'stopped' as const, phase: previous.phase, startedAt: previous.startedAt, stoppedAt: previous.endedAt }
  const reload = vi.fn(async () => {
    setSaved(stopped)
    hook.mockReturnValue({ ...editor, doc: stopped })
  })
  hook.mockReturnValue({ ...editor, doc: scheduled, reload })
  const get = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, options) => {
    if (url.endsWith('/cancel-schedule')) return Promise.resolve(Response.json({ doc: stopped, revision: 4 }))
    if (url.includes('/results?')) return Promise.resolve(Response.json({ phases: [previous], snapshot }))
    return get(url, options)
  })

  const view = render(<TestPage id={doc.id} surface={surface} />)
  expect(screen.getByText('Scheduled')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel schedule' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel schedule' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(reload).toHaveBeenCalledOnce()
  expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(/\/cancel-schedule$/),
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ phase: scheduled.phase }) }))
  view.rerender(<TestPage id={doc.id} surface={surface} />)
  expect(screen.getByText('Stopped', { selector: '.xp-ui-status' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Results' }).getAttribute('href')).toBe(`/admin/experiments/${doc.id}/results`)
  view.unmount()

  render(<ResultsRoute id={doc.id} surface={surface} />)
  const round = await screen.findByRole<HTMLButtonElement>('combobox', { name: 'Round' })
  expect(round.value).toBe(String(previous.phase))
  fireEvent.click(round)
  const options = within(screen.getByRole('listbox')).getAllByRole('option')
  expect(options).toHaveLength(1)
  expect(options[0]?.getAttribute('aria-selected')).toBe('true')
})

test('Cancel schedule in the results header replaces the canceled round in place', async () => {
  const { doc, test: editor, surface, fetcher, setSaved } = setup('scheduled')
  const snapshot = fixture('T4-stopped')
  const previous = { ...phaseFor(snapshot), endedAt: snapshot.window.to }
  const upcoming = { ...previous, phase: previous.phase + 1, startedAt: doc.startedAt!, endedAt: null }
  const scheduled = { ...doc, phase: upcoming.phase }
  const stopped = { ...doc, status: 'stopped' as const, phase: previous.phase, startedAt: previous.startedAt, stoppedAt: previous.endedAt }
  const reload = vi.fn(async () => {
    setSaved(stopped)
    hook.mockReturnValue({ ...editor, doc: stopped })
  })
  hook.mockReturnValue({ ...editor, doc: scheduled, reload })
  setSaved(scheduled)
  const get = fetcher.getMockImplementation()!
  let canceled = false
  fetcher.mockImplementation((url, options) => {
    if (url.endsWith('/cancel-schedule')) {
      canceled = true
      return Promise.resolve(Response.json({ doc: stopped, revision: 4 }))
    }
    if (url.includes('/results?')) {
      if (!canceled) return Promise.resolve(Response.json({ phases: [previous, upcoming], snapshot: null }))
      if (new URL(url, 'https://example.test').searchParams.get('phase') === String(upcoming.phase)) {
        return Promise.resolve(Response.json({ errors: [{ message: 'Round not found' }] }, { status: 404 }))
      }
      return Promise.resolve(Response.json({ phases: [previous], snapshot }))
    }
    return get(url, options)
  })

  const view = render(<ResultsRoute id={doc.id} surface={surface} />)
  const round = await screen.findByRole<HTMLButtonElement>('combobox', { name: 'Round' })
  await waitFor(() => expect(round.value).toBe(String(upcoming.phase)))
  fireEvent.click(screen.getByRole('button', { name: /^Actions for / }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel schedule' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel schedule' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(reload).toHaveBeenCalledOnce()
  view.rerender(<ResultsRoute id={doc.id} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  expect(screen.getByRole<HTMLButtonElement>('combobox', { name: 'Round' }).value).toBe(String(previous.phase))
})

test.each([
  ['flag', 'running'], ['flag', 'stopped'], ['code', 'running'], ['code', 'stopped'],
] as const)('the What section stays editable for a %s test that is %s', async (kind, status) => {
  const flagPoint = { id: 'signup', label: 'Signup callout', params: {}, defaultParams: {}, effectiveDefaults: {} }
  const p = props({ kind, status, exposurePolicy: 'manual', flagPoint: kind === 'flag' ? flagPoint.id : undefined })
  hook.mockReturnValue(p.test)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('/xp-metrics') ? { docs: [] } : { keys: [] })))
  const { container } = render(<TestPage id={p.test.doc!.id} surface={{ ...p.surface, flagPoints: [flagPoint] }} />)
  await act(async () => {})
  const section = container.querySelector<HTMLElement>('#section-what')!
  const what = within(section)
  expect(what.getByRole<HTMLInputElement>('textbox', { name: 'Test name' }).readOnly).toBe(false)
  expect(what.getByRole<HTMLTextAreaElement>('textbox', { name: 'Why are you testing this? (optional)' }).readOnly).toBe(false)
  expect(section.querySelector('.xp-section-lock')).toBeNull()
  expect(what.queryByText("Can't be changed in this state.")).toBeNull()
  if (kind === 'flag') {
    const binding = within(what.getByText('Signup callout').closest<HTMLElement>('.xp-setting-binding')!)
    expect(binding.getByText('Set when the test was created.').classList.contains('xp-ui-help')).toBe(true)
    expect(what.getAllByText('Set when the test was created.')).toHaveLength(1)
  } else {
    expect(what.queryByText('Set when the test was created.')).toBeNull()
  }
})

test('the row menu supports arrow navigation, Home, End, Escape and Tab with a named trigger', async () => {
  const { doc, surface } = setup('running')
  render(<TestsHome {...surface} />)
  const trigger = await screen.findByRole('button', { name: `Actions for ${doc.name}` })
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowUp' })
  const menu = screen.getByRole('menu', { name: `Actions for ${doc.name}` })
  const items = within(menu).getAllByRole('menuitem')
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(trigger.getAttribute('aria-controls')).toBe(menu.id)
  expect(document.activeElement).toBe(items.at(-1))
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(items[0])
  fireEvent.keyDown(document.activeElement!, { key: 'End' })
  expect(document.activeElement).toBe(items.at(-1))
  fireEvent.keyDown(document.activeElement!, { key: 'Home' })
  expect(document.activeElement).toBe(items[0])
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(trigger)
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
  expect(screen.queryByRole('menu')).toBeNull()
})

test.each(['Test page', 'All tests', 'Puck sidebar'].flatMap(surfaceName => [
  { surfaceName, state: 'ready' as const, label: 'Start', body: ACTIONS_COPY.startBody },
  { surfaceName, state: 'stopped' as const, label: 'Start a new round', body: ACTIONS_COPY.restartBody },
]))('$surfaceName confirms $label with all applicable readiness caveats before posting', async ({ surfaceName, state, label, body }) => {
  const { doc, test: editor, surface, fetcher } = setup(state)
  const goalNote = 'The Sign up goal is outside the test block.'
  editor.preflight = {
    ...preflight([
      { code: 'page-targets-unchecked', ok: true, warning: true },
      { code: 'goal-in-some-versions', ok: true, warning: true, detail: [{ metricId: 4, name: 'Join' }] },
      { code: 'placement-unchecked', ok: true, warning: true, detail: { collection: 'pages', id: 9, path: '/landing' } },
      { code: 'make-content-unsupported', ok: true, warning: true, detail: 'Landing page' },
      { code: 'version-identical', ok: true, warning: true, detail: { arm: 'variantA' } },
    ]),
    placements: [{ collection: 'pages', id: 9, title: 'Landing page', ok: true }],
    browserWritablePrimaryId: 1,
    goalNotes: [{ metricId: 5, message: goalNote }, { metricId: '5', message: goalNote }],
  }
  const get = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url, options) => url.endsWith('/start')
    ? Promise.resolve(Response.json({ doc: { ...doc, status: 'running', phase: (doc.phase ?? 0) + 1 }, revision: 2 }))
    : get(url, options))
  const posts = () => fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')
  render(surfaceName === 'Test page' ? <TestPage id={doc.id} surface={surface} />
    : surfaceName === 'All tests' ? <TestsHome {...surface} /> : <QuickTestActions test={editor} surface={surface} />)
  const menu = surfaceName === 'All tests' && state === 'stopped'
  const trigger = await screen.findByRole('button', { name: menu ? `Actions for ${doc.name}` : label })
  const title = state === 'ready' ? `Start “${doc.name}”?` : `Start a new round for “${doc.name}”?`
  function open() {
    fireEvent.click(trigger)
    if (menu) fireEvent.click(screen.getByRole('menuitem', { name: label }))
    return screen.getByRole('dialog', { name: title })
  }
  const dialog = open()
  expect(posts()).toHaveLength(0)
  const content = within(dialog)
  const description = document.getElementById(dialog.getAttribute('aria-describedby')!)!
  expect(description.contains(content.getByText(body))).toBe(true)
  expect(within(content.getByRole('list')).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    "Version pages aren't checked; make sure each one is published.",
    METRICS_COPY.browserWritablePrimary,
    "Join appears in some versions but not all, so the comparison wouldn't be fair. Add it to every version, or choose another goal.",
    "Landing page couldn't be checked, so the test can't confirm every version shows the same goals. Check that you can open it.",
    "Landing page has more than one language, so Make it the content isn't available for it; you'll copy the winning version by hand.",
    'Short headline looks the same as Control, so the test would compare nothing. Change it before you start.',
    goalNote,
  ])
  expect(content.getByRole('link', { name: /Landing page couldn't be checked/ }).getAttribute('href')).toBe('/admin/collections/pages/9')
  const cancel = content.getByRole('button', { name: 'Cancel' })
  expect(document.activeElement).toBe(cancel)
  fireEvent.click(cancel)
  expect(posts()).toHaveLength(0)
  expect(document.activeElement).toBe(trigger)
  const confirm = within(open()).getByRole('button', { name: label })
  expect(confirm.classList.contains('xp-ui-button--primary')).toBe(true)
  act(() => { confirm.click(); confirm.click() })
  await waitFor(() => expect(screen.queryByRole('dialog', { name: title })).toBeNull())
  expect(posts()).toHaveLength(1)
  expect(posts()[0]?.[0]).toBe('/custom-api/xp/experiments/xp1/start')
  expect(JSON.parse(posts()[0]![1]!.body as string)).toEqual({ phase: doc.phase })
})

test('archive runs in the list, retains a refusal, and focuses the archived disclosure on success', async () => {
  const { doc, surface, fetcher, setSaved } = setup('stopped')
  const get = fetcher.getMockImplementation()!
  let finish!: (response: Response) => void
  fetcher.mockImplementation((url, options) => options?.method === 'POST'
    ? new Promise<Response>(resolve => { finish = resolve }) : get(url, options))
  render(<TestsHome {...surface} />)
  const trigger = await screen.findByRole('button', { name: `Actions for ${doc.name}` })
  function open() {
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    return within(screen.getByRole('dialog', { name: 'Archive “Registration donation ask”?' }))
  }
  let dialog = open()
  const archive = dialog.getByRole('button', { name: 'Archive' })
  expect(archive.classList.contains('xp-ui-button--danger')).toBe(true)
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  expect(document.activeElement).toBe(cancel)
  expect(archive.parentElement?.classList.contains('xp-ui-confirm-actions')).toBe(true)
  expect(archive.parentElement?.firstElementChild).toBe(cancel)
  expect(readFileSync(new NodeURL('../../../src/ui/ui.css', import.meta.url), 'utf8')).toMatch(/\.xp-ui-confirm-actions\s*\{[^}]*\bgap:/)
  const description = dialog.getByText(archiveCopy('Control'))
  expect(archive.closest('dialog')?.getAttribute('aria-describedby')).toBe(description.id)
  act(() => { archive.click(); archive.click() })
  expect(archive.getAttribute('aria-busy')).toBe('true')
  fireEvent.keyDown(archive, { key: 'Escape' })
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1)
  expect(JSON.parse(fetcher.mock.calls.find(([, options]) => options?.method === 'POST')![1]!.body as string))
    .toEqual({ mode: 'stopped', phase: doc.phase })
  await act(async () => finish(Response.json({ errors: [{ code: 'forbidden' }] }, { status: 403 })))
  expect(dialog.getByRole('alert').textContent).toBe(API_MESSAGES.forbidden)
  fireEvent.keyDown(cancel, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)

  dialog = open()
  fireEvent.click(dialog.getByRole('button', { name: 'Archive' }))
  const saved = { ...doc, status: 'archived' as const }
  setSaved(saved)
  await act(async () => finish(Response.json({ doc: saved, revision: 4 })))
  await waitFor(() => expect(document.activeElement).toBe(archivedGroup().querySelector('summary')))
  expect(screen.queryByRole('heading', { name: 'Stopped' })).toBeNull()
  expect(archivedGroup().open).toBe(false)
})

test('a managing user without results access can restart from the list after the dialog checks readiness', async () => {
  const { doc, surface, fetcher } = setup('stopped')
  render(<TestsHome {...surface} canReadResults={false} />)
  const trigger = await screen.findByRole('button', { name: `Actions for ${doc.name}` })
  expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe('/admin/experiments/xp1')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetcher.mock.calls.some(([url]) => url.includes('/summary?'))).toBe(false)
  fireEvent.click(trigger)
  expect(screen.queryByRole('menuitem', { name: 'Decide' })).toBeNull()
  const restart = screen.getByRole('menuitem', { name: 'Start a new round' })
  expect(restart.hasAttribute('aria-disabled')).toBe(false)
  fireEvent.click(restart)
  const dialog = within(screen.getByRole('dialog', { name: 'Start a new round for “Registration donation ask”?' }))
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Start a new round' }).disabled).toBe(false)
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(document.activeElement).toBe(trigger)
})
