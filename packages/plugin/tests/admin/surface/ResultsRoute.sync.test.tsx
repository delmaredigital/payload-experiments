// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ResultsRoute } from '../../../src/admin/surface/ResultsRoute.js'
import { props } from './readiness/fixtures.js'
import { fixture, phaseFor } from '../results/fixtures.js'

const mocks = vi.hoisted(() => ({ hook: vi.fn() }))
vi.mock('../../../src/testSurface/surface/useTestDocument.js', () => ({ useTestDocument: mocks.hook }))
vi.mock('@payloadcms/ui', async () => (await import('../_helpers/payloadUiMock.js')).payloadUiMock())
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const json = (body: unknown) => new Response(JSON.stringify(body))

test('stopping in the header fetches fresh results and removes the running sentence', async () => {
  const snapshot = fixture('T4')
  snapshot.power = { ...snapshot.power, feasible: true, daysRemaining: 0 }
  const phase = phaseFor(snapshot)
  let p = props({ id: 12, status: 'running', phase: 1 })
  const surface = { ...p.surface, canReadResults: true }
  mocks.hook.mockImplementation(() => p.test)
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('/xp-experiments/')) return json(p.test.doc)
    if (url.endsWith('/preflight')) return json({ placements: [] })
    return json({ phases: [phase], snapshot })
  })
  vi.stubGlobal('fetch', fetcher)
  const view = render(<ResultsRoute id={12} surface={surface} />)
  await screen.findByText('Keep running to the planned end date.')
  const resultReads = () => fetcher.mock.calls.filter(([url]) => url.includes('/results?')).length
  const before = resultReads()
  p = props({ ...p.test.doc!, status: 'stopped' })
  view.rerender(<ResultsRoute id={12} surface={surface} />)
  await screen.findByRole('table', { name: 'Registrations' })
  await waitFor(() => expect(resultReads()).toBeGreaterThan(before))
  expect(screen.queryByText('Keep running to the planned end date.')).toBeNull()
})

test.each([{ phase: 2 }, { allocation: 80 }, { metrics: { primary: 1, secondary: [2, 4], guardrails: [3] } }])('header change %j refetches the results body', async update => {
  let p = props({ id: 12, status: 'running', phase: 1, allocation: 40 })
  const surface = { ...p.surface, canReadResults: true }
  mocks.hook.mockImplementation(() => p.test)
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('/xp-experiments/')) return json(p.test.doc)
    if (url.endsWith('/preflight')) return json({ placements: [] })
    return json({ phases: [], snapshot: null })
  })
  vi.stubGlobal('fetch', fetcher)
  const view = render(<ResultsRoute id={12} surface={surface} />)
  await screen.findByText(/No results yet/)
  const before = fetcher.mock.calls.filter(([url]) => url.includes('/results?')).length
  p = props({ ...p.test.doc!, ...update })
  view.rerender(<ResultsRoute id={12} surface={surface} />)
  await screen.findByText(/No results yet/)
  expect(fetcher.mock.calls.filter(([url]) => url.includes('/results?'))).toHaveLength(before + 1)
})

test('a status refresh keeps the open decision note and disables submission when the round is no longer available', async () => {
  const snapshot = fixture('T4')
  const phase = phaseFor(snapshot)
  let p = props({ id: 12, status: 'running', phase: phase.phase })
  const surface = { ...p.surface, canReadResults: true }
  mocks.hook.mockImplementation(() => p.test)
  const { showModal, close } = HTMLDialogElement.prototype
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/xp-experiments/')) return json(p.test.doc)
    if (url.endsWith('/preflight')) return json({ placements: [] })
    return json({ phases: [phase], snapshot })
  }))
  try {
    const view = render(<ResultsRoute id={12} surface={surface} />)
    const decide = await screen.findByRole('button', { name: 'Decide' })
    await act(async () => { fireEvent.click(decide) })
    const dialog = screen.getByRole('dialog')
    const note = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: /note/i })
    fireEvent.change(note, { target: { value: 'My unfinished note' } })
    p = props({ ...p.test.doc!, status: 'archived' })
    await act(async () => { view.rerender(<ResultsRoute id={12} surface={surface} />) })
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(note.value).toBe('My unfinished note')
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Decide' }).disabled).toBe(true)
    expect(within(dialog).getByRole('alert').textContent).toContain('Copy your note')
  } finally {
    cleanup()
    HTMLDialogElement.prototype.showModal = showModal
    HTMLDialogElement.prototype.close = close
  }
})
