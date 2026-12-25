// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { doc, preflight, props } from '../readiness/fixtures.js'
import { TestPage } from '../../../../src/admin/surface/test/TestPage.js'
import { ResultsRoute } from '../../../../src/admin/surface/ResultsRoute.js'
import { TestSurface } from '../../../../src/testSurface/surface/test/TestSurface.js'
import { DELETE_TEST } from '../../../../src/testSurface/copy/testPage.js'
import type { TestDocument } from '../../../../src/testSurface/surface/testDocument.model.js'
vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())
const hook = vi.hoisted(() => vi.fn())
vi.mock('../../../../src/testSurface/surface/useTestDocument.js', () => ({ useTestDocument: hook }))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
test('test-page delete sits inside measured footer clearance, away from Start', () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ docs: [] })))
  const p = props()
  hook.mockReturnValue({ ...p.test, loadState: 'ready', errors: {}, chosenPages: {} })
  render(<TestPage id={p.test.doc!.id} surface={p.surface} />)
  const action = screen.getByRole('button', { name: 'Delete test' })
  expect(action.closest('.xp-test-page--setup')).toBeTruthy()
  expect(action.closest('.xp-test-content')).toBeTruthy()
  expect(action.closest('.xp-test-readiness-bar')).toBeNull()
})


test.each([200, 404])('test-page delete returns to the list with its confirmation (HTTP %s)', async status => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  const navigate = vi.fn(), original = window
  vi.stubGlobal('window', new Proxy(original, { get(target, key) { return key === 'location' ? { ...target.location, assign: navigate } : Reflect.get(target, key) } }))
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => init?.method === 'DELETE' ? new Response('{}', { status })
    : Response.json(url.endsWith('/delete-impact') ? { effect: 'none' } : { docs: [] })))
  const p = props()
  hook.mockReturnValue({ ...p.test, loadState: 'ready', errors: {}, chosenPages: {} })
  render(<TestPage id={p.test.doc!.id} surface={p.surface} />)
  fireEvent.click(screen.getByRole('button', { name: 'Delete test' }))
  await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name: 'Delete test' }).disabled).toBe(false))
  const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete test' })
  expect(confirm.classList.contains('xp-ui-button--danger')).toBe(true)
  fireEvent.click(confirm)
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/admin/collections/xp-experiments?deleted=${status === 404 ? 'already' : 'done'}`))
})

test('test page passes the selected content language to the delete check', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  const fetch = vi.fn(async () => Response.json({ effect: 'none' })); vi.stubGlobal('fetch', fetch)
  const p = props(); hook.mockReturnValue({ ...p.test, loadState: 'ready', errors: {}, chosenPages: {} })
  render(<TestPage id={p.test.doc!.id} surface={{ ...p.surface, contentLocale: 'fr' }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Delete test' }))
  await waitFor(() => expect(fetch).toHaveBeenCalledWith(`${p.surface.apiRoute}/xp/experiments/${p.test.doc!.id}/delete-impact?locale=fr`, expect.objectContaining({ method: 'GET' })))
})

async function setupLivePage(initial: TestDocument, transition?: (url: string) => Promise<Response>, fromResults = false) {
  const actual = await vi.importActual<typeof import('../../../../src/testSurface/surface/useTestDocument.js')>('../../../../src/testSurface/surface/useTestDocument.js')
  hook.mockImplementation(actual.useTestDocument)
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  let serverDoc = { updatedAt: '2026-12-02T00:00:00.000Z', phase: 0, ...initial }
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST' && transition) return transition(url)
    if (url.endsWith('/preflight')) return Response.json(preflight())
    if (url.endsWith('/version')) {
      const { updatedAt, status, phase } = serverDoc
      return Response.json({ updatedAt, status, phase })
    }
    if (url.endsWith('/delete-impact')) return Response.json({ errors: [{ code: 'invalid-status' }] }, { status: 409 })
    if (url.includes('/results')) return Response.json({ experiment: serverDoc, phases: [], snapshot: null })
    if (url.endsWith(`/xp-experiments/${initial.id}?depth=0`)) return Response.json(serverDoc)
    return Response.json({ docs: [] })
  })
  vi.stubGlobal('fetch', fetch)
  const surface = { ...props().surface, canReadResults: fromResults }
  const testPage = <TestPage id={initial.id} surface={surface} />
  const view = render(fromResults ? <ResultsRoute id={initial.id} surface={surface} /> : testPage)
  return { setServerDoc(next: TestDocument) { serverDoc = { updatedAt: '2026-12-02T00:01:00.000Z', phase: 0, ...next } }, openTestPage() { view.rerender(testPage) } }
}

test.each(['becoming visible', 'delete impact'] as const)('a stale draft page reloads the stopped test after %s', async trigger => {
  const { setServerDoc } = await setupLivePage(doc)
  const remove = await screen.findByRole('button', { name: 'Delete test' })
  fireEvent.change(screen.getByLabelText('Test name'), { target: { value: 'Unfinished name' } })
  setServerDoc({ ...doc, name: 'Newer saved name', status: 'stopped' })
  if (trigger === 'becoming visible') {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    visibility.mockReturnValue('visible')
    await act(async () => { fireEvent(document, new Event('visibilitychange')) })
  } else {
    fireEvent.click(remove)
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveProperty('textContent', DELETE_TEST.archiveFirst))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
  }
  // The reloaded stopped test offers Archive in the bar, and no Delete.
  await screen.findByRole('button', { name: 'Archive' })
  expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>('Test name').value).toBe('Unfinished name')
  expect(screen.getByText('Newer saved name', { selector: '.xp-field-draft-notice strong' })).toBeTruthy()
})

test.each(['stopped', 'decided'] as const)('a %s test offers no Delete and no help line under the bar buttons (the archive confirmation says it can be deleted later)', async status => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ docs: [] })))
  const p = props({ status })
  hook.mockReturnValue(p.test)
  const { unmount } = render(<TestPage id={doc.id} surface={p.surface} />)
  expect(screen.queryByText(DELETE_TEST.archiveFirst)).toBeNull()
  expect(document.querySelector('.xp-readiness__actions .xp-ui-help')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull()
  unmount()
  render(<TestSurface id={doc.id} surface={p.surface} embedded />)
  expect(screen.queryByText(DELETE_TEST.archiveFirst)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull()
})

test.each(['draft', 'archived'] as const)('the page editor sidebar never offers Delete for a %s test', status => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ docs: [] })))
  const p = props({ status })
  hook.mockReturnValue(p.test)
  render(<TestSurface id={doc.id} surface={p.surface} embedded />)
  expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull()
})

test.each(['stopped', 'decided'] as const)('a pending archive from %s exposes Delete only after the server archives it', async status => {
  const before = { ...doc, status, ...(status === 'decided' ? { decision: { contentReport: { docs: [] } } } : {}) }
  const after: TestDocument = { ...before, status: 'archived' }
  let finish!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { finish = resolve })
  const archive = vi.fn(() => pending)
  const { setServerDoc, openTestPage } = await setupLivePage(before, archive, status === 'stopped')
  const name = status === 'stopped' ? 'Archive' : 'Finish archiving'
  // On the results page Archive sits in the header's … menu; Finish archiving stays a button.
  if (status === 'stopped') {
    fireEvent.click(await screen.findByRole('button', { name: `Actions for ${doc.name}` }))
    fireEvent.click(await screen.findByRole('menuitem', { name }))
  } else fireEvent.click(await screen.findByRole('button', { name }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
  expect(archive).toHaveBeenCalledExactlyOnceWith(`/custom-api/xp/experiments/${doc.id}/archive`)
  expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull()
  expect(screen.queryByText('Archived')).toBeNull()
  setServerDoc(after)
  await act(async () => { finish(Response.json({ doc: after, revision: 2 })) })
  if (status === 'stopped') {
    await screen.findByText('Archived')
    openTestPage()
  }
  expect(await screen.findByRole('button', { name: 'Delete test' })).toBeTruthy()
})

test('a partial make-content response still shows a decided test without Delete', async () => {
  const decided = { ...doc, status: 'decided' as const, decision: { winnerArm: 'variantA' } }
  const docs = [{ collection: 'pages', id: 1, title: 'Welcome page', ok: false, detail: 'locked' }]
  await setupLivePage(decided, async () => Response.json({
    doc: { ...decided, decision: { ...decided.decision, contentReport: { docs } } }, docs, revision: 2,
  }))
  fireEvent.click(await screen.findByRole('button', { name: 'Make it the content' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: 'Make it the content' }))
  await dialog.findByText(/Welcome page/)
  expect(screen.queryByText('Archived')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull()
})
