// @vitest-environment jsdom
import { BroadcastChannel } from 'node:worker_threads'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
vi.mock('@payloadcms/ui', async () => (await import('../_helpers/payloadUiMock.js')).payloadUiMock())
import { ResultsRoute } from '../../../src/admin/surface/ResultsRoute.js'
import type { TestDocument } from '../../../src/testSurface/surface/testDocument.model.js'
import { watchTestDocument } from '../../../src/testSurface/surface/watchTestDocument.js'
import { API_MESSAGES } from '../../../src/testSurface/copy/common.js'
import { props } from './readiness/fixtures.js'
vi.mock('../../../src/testSurface/surface/readiness/parts.js', () => ({ readinessParts: {
  Banner: () => null, SaveStatus: () => null,
} }))
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const at = new Date(2026, 10, 3, 12).toISOString()
const eligible = props({ id: 'page/test', kind: 'page', status: 'archived', phase: 1, decision: { phase: 1, winnerArm: 'variantA' } }).test.doc!
const surface = { ...props().surface, canReadResults: true, userId: 7, userCollection: 'editors' }
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

function setup(doc: TestDocument = eligible, options: { refusal?: Response; author?: Response | Error } = {}) {
  let saved = structuredClone(doc)
  const fetcher = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.endsWith('/release-pages')) {
      if (options.refusal) return options.refusal
      saved = { ...saved, decision: { ...(saved.decision as object), pagesReleasedAt: at, pagesReleasedBy: '7' } }
      return json({ doc: saved, revision: 2 })
    }
    if (url.includes('/editors/')) {
      if (options.author instanceof Error) throw options.author
      return options.author ?? json({ name: 'Alex Editor', email: 'alex@example.test' })
    }
    if (url.includes('/xp-experiments/')) return json(saved)
    if (url.endsWith('/preflight')) return json({ checks: [], placements: [] })
    return json({ phases: [], snapshot: null, decision: saved.decision })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

test('eligible manager action is secondary and grouped above the results body; Cancel is focused', async () => {
  setup()
  render(<ResultsRoute id={eligible.id} surface={surface} />)
  const action = await screen.findByRole('button', { name: 'Release pages' })
  expect(action.classList.contains('xp-ui-button--secondary')).toBe(true)
  expect(action.closest('.xp-tests-shell-header')).toBeTruthy()
  expect(action.closest('.xp-results-header-actions')).toBeTruthy()
  // Delete stays reachable from the header menu next to it.
  expect(screen.getByRole('button', { name: /^Actions for / })).toBeTruthy()
  fireEvent.click(action)
  expect(screen.getByRole('dialog', { name: `Release pages for “${eligible.name}”?` })).toBeTruthy()
  expect(screen.getByText('Every address shows its own page again. The result stays recorded.')).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test.each([
  { kind: 'block' }, { kind: 'flag' }, { kind: 'code' }, { status: 'draft' }, { status: 'running' }, { status: 'stopped' }, { status: 'decided' },
  { decision: { phase: 1, winnerArm: 'variantA', discardedAt: at } },
  { decision: { phase: 1, winnerArm: 'variantA', pagesReleasedAt: at } },
  { decision: { phase: 1 } },
] as Partial<TestDocument>[])('action is hidden for %j', async patch => {
  setup({ ...eligible, ...patch })
  render(<ResultsRoute id={eligible.id} surface={surface} />)
  await screen.findByText(/No results yet/)
  expect(screen.queryByRole('button', { name: 'Release pages' })).toBeNull()
})
test('non-managers have no release action or manager document read', async () => {
  const fetcher = setup()
  render(<ResultsRoute id={eligible.id} surface={{ ...surface, canManage: false }} />)
  await screen.findByText(/No results yet/)
  expect(screen.queryByRole('button', { name: 'Release pages' })).toBeNull()
  expect(fetcher.mock.calls.some(([url]) => url.includes('/xp-experiments/'))).toBe(false)
})

test('results-only readers never see a release line or who released, even if a release is recorded', async () => {
  const fetcher = setup({ ...eligible, decision: { phase: 1, winnerArm: 'variantA', pagesReleasedAt: at, pagesReleasedBy: '7' } })
  render(<ResultsRoute id={eligible.id} surface={{ ...surface, canManage: false }} />)
  await screen.findByText(/No results yet/)
  expect(screen.queryByText(/Pages released/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Release pages' })).toBeNull()
  expect(fetcher.mock.calls.some(([url]) => url.includes('/xp-experiments/'))).toBe(false)
})

test('success posts once, latches Escape while busy, refetches the document and shows the audit line', async () => {
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  let finish!: () => void
  fetcher.mockImplementation((url, init) => url.endsWith('/release-pages') ? new Promise(resolve => {
    finish = () => { void original(url, init).then(resolve) }
  }) : original(url, init))
  const view = render(<ResultsRoute id={eligible.id} surface={surface} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Release pages' }))
  const dialog = screen.getByRole('dialog')
  const submit = within(dialog).getByRole('button', { name: 'Release pages' }) as HTMLButtonElement
  expect(submit.classList.contains('xp-ui-button--danger')).toBe(true)
  const reads = () => fetcher.mock.calls.filter(([url]) => url.includes('/xp-experiments/')).length
  const before = reads()
  act(() => { submit.click(); submit.click() })
  expect(submit.getAttribute('aria-disabled')).toBe('true')
  expect(submit.getAttribute('aria-busy')).toBe('true')
  fireEvent.keyDown(dialog, { key: 'Escape' })
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(screen.getByRole('dialog')).toBe(dialog)
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  expect(fetcher.mock.calls.find(([, init]) => init?.method === 'POST')).toEqual([
    '/custom-api/xp/experiments/page%2Ftest/release-pages', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{"phase":1}',
    },
  ])
  await act(async () => finish())
  await screen.findByText('Pages released Nov 3, 2026 by you')
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Release pages' })).toBeNull())
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(reads()).toBeGreaterThan(before)
  expect(fetcher.mock.calls.some(([url]) => url.includes('/editors/'))).toBe(false)
  view.unmount()
  render(<ResultsRoute id={eligible.id} surface={surface} />)
  expect(await screen.findByText('Pages released Nov 3, 2026 by you')).toBeTruthy()
})

test('refusal stays in the dialog with the mapped error until dismissed', async () => {
  setup(eligible, { refusal: json({ errors: [{ code: 'forbidden', message: 'Private server detail' }] }, 403) })
  render(<ResultsRoute id={eligible.id} surface={surface} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Release pages' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Release pages' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(await dialog.findByRole('alert')).toHaveProperty('textContent', API_MESSAGES.forbidden)
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Release pages' }).disabled).toBe(true)
  expect(screen.queryByText('Private server detail')).toBeNull()
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: 'Release pages' })).toBeTruthy()
})

test('a successful release notifies another watcher after the results view unmounts', async () => {
  vi.stubGlobal('BroadcastChannel', BroadcastChannel)
  const fetcher = setup()
  const original = fetcher.getMockImplementation()!
  let finish!: () => void
  fetcher.mockImplementation((url, init) => url.endsWith('/release-pages') ? new Promise(resolve => {
    finish = () => { void original(url, init).then(resolve) }
  }) : original(url, init))
  const check = vi.fn(async () => 'ok' as const)
  const watcher = watchTestDocument('/custom-api/', eligible.id, check)
  watcher.start('ok')
  try {
    const view = render(<ResultsRoute id={eligible.id} surface={surface} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Release pages' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Release pages' }))
    view.unmount()
    await act(async () => finish())
    await waitFor(() => expect(check).toHaveBeenCalledWith({ broadcast: true, returned: false }))
  } finally {
    watcher.close()
  }
})

test.each([
  [json({ name: 'Alex Editor', email: 'alex@example.test' }), 'Pages released Nov 3, 2026 by Alex Editor'],
  [json({ email: 'alex@example.test' }), 'Pages released Nov 3, 2026 by alex@example.test'],
  [json({}, 403), 'Pages released Nov 3, 2026'],
  [new Error('offline'), 'Pages released Nov 3, 2026'],
] as const)('later visits resolve the author once or retain the date (%s)', async (author, line) => {
  const fetcher = setup({ ...eligible, decision: { winnerArm: 'variantA', pagesReleasedAt: at, pagesReleasedBy: 'other/editor' } }, { author })
  render(<ResultsRoute id={eligible.id} surface={surface} />)
  await screen.findByText(line)
  await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url.includes('/editors/'))).toHaveLength(1))
  const url = new URL(fetcher.mock.calls.find(([url]) => url.includes('/editors/'))![0], 'https://example.test')
  expect(url.pathname).toBe('/custom-api/editors/other%2Feditor')
  expect(Object.fromEntries(url.searchParams)).toEqual({ depth: '0', 'select[name]': 'true', 'select[email]': 'true' })
})

test.each([
  [json({ name: 'Alex Editor' }), 'Pages released Nov 3, 2026 by Alex Editor'],
  [json({}, 403), 'Pages released Nov 3, 2026'],
] as const)('a user-less surface resolves the release author or keeps the date (%s)', async (author, line) => {
  const fetcher = setup({ ...eligible, decision: { winnerArm: 'variantA', pagesReleasedAt: at, pagesReleasedBy: '7' } }, { author })
  render(<ResultsRoute id={eligible.id} surface={{ ...surface, userId: undefined }} />)
  await screen.findByText(line)
  await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url.includes('/editors/7?'))).toHaveLength(1))
  expect(screen.queryByText('Pages released Nov 3, 2026 by you')).toBeNull()
})
