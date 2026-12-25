// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
vi.mock('@payloadcms/ui', async () => (await import('../_helpers/payloadUiMock.js')).payloadUiMock())
import type { TestsSurfaceProps } from '../../../src/types/surface.js'
import { TestsHome } from '../../../src/admin/surface/TestsHome.js'
import { TestsSurface } from '../../../src/admin/surface/TestsSurface.js'
import { API_MESSAGES } from '../../../src/testSurface/copy/common.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL as NodeURL } from 'node:url'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function fetchData(docs: unknown[], summaries = {}, totalDocs = docs.length) {
  const fetch = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('/summary?') ? summaries : { docs, totalDocs })))
  vi.stubGlobal('fetch', fetch)
  return fetch
}
test('loading then empty state with the creation and Goals links', async () => {
  const fetch = fetchData([])
  const { container } = render(<TestsHome adminRoute="/control" apiRoute="/data" canManage />)
  expect(screen.getByText('Loading tests…').getAttribute('role')).toBe('status')
  // The words are for screen readers; the screen shows a group of rows in the list's own shape.
  expect(screen.getByText('Loading tests…').className).toBe('xp-ui-sr-only')
  const skeleton = container.querySelector('[data-skeleton] > [aria-hidden="true"]')!
  expect(skeleton.querySelector('.xp-tests-group > .xp-tests-group-head > .xp-ui-skeleton-bar')).not.toBeNull()
  const rows = skeleton.querySelectorAll('.xp-tests-list > .xp-tests-row')
  expect(rows).toHaveLength(3)
  for (const row of rows) {
    expect(row.querySelectorAll('.xp-tests-row-main .xp-ui-skeleton-bar')).toHaveLength(2)
    expect(row.querySelector(':scope > .xp-ui-skeleton-bar--button')).not.toBeNull()
  }
  expect(await screen.findByText('Create a test to learn what works.')).toBeTruthy()
  expect(container.querySelector('[data-skeleton]')).toBeNull()
  expect(screen.getAllByRole('link', { name: 'New test' }).every(link => link.getAttribute('href') === '/control/experiments/new')).toBe(true)
  expect(screen.getByRole('link', { name: 'Goals' }).getAttribute('href')).toBe('/control/collections/xp-metrics')
  const url = new URL(fetch.mock.calls[0]![0], 'https://example.test')
  expect(url.pathname).toBe('/data/xp-experiments')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    depth: '0', sort: 'id', limit: '100', page: '1',
    'select[name]': 'true', 'select[kind]': 'true', 'select[status]': 'true',
    'select[analysis]': 'true', 'select[arms]': 'true', 'select[decidedAt]': 'true',
    'select[startedAt]': 'true', 'select[updatedAt]': 'true', 'select[phase]': 'true', 'select[allocation]': 'true', 'select[decision]': 'true', 'select[unitType]': 'true', 'select[flagPoint]': 'true',
    'select[schedule]': 'true', 'select[pausedAt]': 'true', 'select[pauseReason]': 'true',
  })
  expect(fetch).toHaveBeenCalledOnce()
  expect(screen.queryByText('Showing the 200 most recent tests.')).toBeNull()
})
test('renders ordered groups, status, verdict, actions, and collapsed archive; search filters by name', async () => {
  const docs = [
    { id: 'a', name: 'Trouble', kind: 'block', status: 'running', analysis: { plannedDurationDays: 28 } },
    { id: 'b', name: 'Healthy', kind: 'flag', status: 'running' },
    { id: 'c', name: 'Ready draft', kind: 'code', status: 'draft' },
    { id: 'd', name: 'Needs setup', kind: 'page', status: 'stopped' },
    { id: 'e', name: 'Finished', kind: 'flag', status: 'decided' },
    { id: 'f', name: 'Old test', kind: 'flag', status: 'archived' },
  ]
  const fetch = fetchData(docs, { a: { exposures: 42, days: 3, verdict: { code: 'data-problem', headline: 'Check the data' } }, c: { ready: true } })
  const { container } = render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  await screen.findByText('Trouble')
  expect(screen.getAllByRole('region').map(region => region.querySelector('h2')?.textContent)).toEqual(['Needs attention', 'Running', 'Ready to start', 'Stopped', 'Decided'])
  expect(screen.getByText('Day 4 of 28 · 42 people so far')).toBeTruthy()
  expect(screen.queryByText('Check the data')).toBeNull()
  expect(container.querySelectorAll('article .xp-ui-status')).toHaveLength(1)
  expect(container.querySelector('.xp-ui-status')?.textContent).toBe('Running')
  // No tooltip that only repeats the chip (and sits under the row link, out of the pointer's reach).
  expect(container.querySelector('article .xp-ui-status')?.closest('[title]')).toBeNull()
  expect(container.querySelector('details .xp-tests-row-line')).toBeNull()
  const archived = container.querySelector('details')!
  expect(archived.open).toBe(false)
  expect(archived.querySelector('summary')?.textContent).toBe('Archived1›')
  const trouble = screen.getByText('Trouble').closest('article')!
  expect(within(trouble).getByRole('link', { name: 'View results' }).getAttribute('href')).toBe('/admin/experiments/a/results')
  const draft = screen.getByText('Ready draft').closest('article')!
  expect(draft.querySelector('.xp-tests-row-line')).toBeNull()
  expect(draft.querySelector('.xp-tests-row-actions .xp-tests-row-action')?.textContent).toBe('Start')
  expect(draft.querySelector('.xp-tests-row-menu-trigger')).toBeTruthy()
  const link = within(draft).getByRole('link', { name: 'Ready draft' })
  expect(link.matches('a.xp-tests-row-link')).toBe(true)
  expect(fireEvent.click(link)).toBe(true)
  expect(link.getAttribute('href')).toBe('/admin/experiments/c')
  expect(fetch.mock.calls[1]?.[0]).toBe('/api/xp/experiments/summary?ids=a,b,c,d,e,f')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'HEALTHY' } })
  expect(screen.queryByText('Trouble')).toBeNull()
  expect(screen.getByText('Healthy')).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing' } })
  expect(screen.getByText('No tests match "nothing".')).toBeTruthy()
  expect(screen.queryByRole('region')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(screen.getByRole('searchbox').getAttribute('value')).toBe('')
  expect(screen.getByText('Trouble')).toBeTruthy()
})
test('list failure offers a retry', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(new Response(JSON.stringify({ docs: [] })))
  vi.stubGlobal('fetch', fetch)
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  expect((await screen.findByRole('alert')).textContent).toContain('Tests could not be loaded.')
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByText('Create a test to learn what works.')
  expect(fetch).toHaveBeenCalledTimes(2)
})
test('a manager sees pause attribution in the list and tooltip without results access', async () => {
  const pausedAt = '2026-12-12T15:00:00.000Z'
  const doc = { id: 'paused', name: 'Hero test', kind: 'block', status: 'paused', pausedAt, pauseReason: 'Awaiting approval' }
  const fetch = vi.fn(async (url: string) => Response.json(url.endsWith('/paused-by')
    ? { paused: { name: 'Morgan Lee', pausedAt } } : { docs: [doc] }))
  vi.stubGlobal('fetch', fetch)
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage canReadResults={false} />)
  const line = 'Paused by Morgan Lee on Dec 12: Awaiting approval'
  expect(await screen.findByText(line)).toBeTruthy()
  expect(screen.queryByTitle(line)).toBeNull()
  expect(fetch.mock.calls.map(([url]) => url.split('?')[0])).toEqual(['/api/xp-experiments', '/api/xp/experiments/paused-by'])
})
test('a failed summary keeps the cards and explains the missing summaries', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('summary?') ? new Response('{}', { status: 503 })
    : new Response(JSON.stringify({ docs: [{ id: '1', name: 'My test', kind: 'flag', status: 'draft' }] }))))
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  await screen.findByText('My test')
  expect(screen.getByRole('alert').textContent).toContain('Some test summaries could not be loaded.')
})
test('summary requests batch at 100 ids', async () => {
  const docs = Array.from({ length: 101 }, (_, index) => ({ id: String(index), name: `Test ${index}`, kind: 'flag', status: 'draft' }))
  const fetch = fetchData(docs)
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  await screen.findByText('Test 100')
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
  expect(fetch.mock.calls[2]?.[0]).toBe('/api/xp/experiments/summary?ids=100')
})
test('list 403 renders the load-error alert', async () => {
  const fetch = vi.fn(async () => new Response('{}', { status: 403 }))
  vi.stubGlobal('fetch', fetch)
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  expect((await screen.findByRole('alert')).textContent).toContain('Tests could not be loaded.')
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  expect(fetch).toHaveBeenCalledOnce()
})
test('250 tests across three pages all render, retaining order and summary batching', async () => {
  const docs = Array.from({ length: 250 }, (_, index) => ({ id: String(index), name: `Test ${index}`, kind: 'flag', status: 'draft' }))
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('/summary?')) return new Response('{}')
    const page = Number(new URL(url, 'https://example.test').searchParams.get('page'))
    return new Response(JSON.stringify({ docs: docs.slice((page - 1) * 100, page * 100), hasNextPage: page < 3 }))
  })
  vi.stubGlobal('fetch', fetch)
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  await screen.findByText('Test 249')
  expect(screen.getAllByRole('article')).toHaveLength(250)
  expect(screen.getAllByRole('article').map(row => row.querySelector('a')?.textContent)).toEqual(docs.map(doc => doc.name))
  expect(fetch).toHaveBeenCalledTimes(6)
  expect(fetch.mock.calls.slice(0, 3).map(([url]) => new URL(url, 'https://example.test').searchParams.get('page'))).toEqual(['1', '2', '3'])
  expect(screen.queryByText('Showing the 200 most recent tests.')).toBeNull()
})
test('missing results never render a green health dot', async () => {
  fetchData([
    { id: 'missing', name: 'Missing summary', kind: 'flag', status: 'running' },
    { id: 'null', name: 'No verdict', kind: 'flag', status: 'running' },
  ], { null: { exposures: 0, days: 0, verdict: null } })
  const { container } = render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  await screen.findByText('Missing summary')
  expect(container.querySelector('.xp-tests-health')).toBeNull()
  expect(screen.queryByText('On track')).toBeNull()
  expect(within(screen.getByRole('region', { name: 'Running' })).getAllByRole('article')).toHaveLength(2)
})
test('home and shell links support the root admin route', async () => {
  fetchData([{ id: '123', name: 'Stopped test', kind: 'flag', status: 'stopped' }])
  const props: TestsSurfaceProps = { route: 'home', adminRoute: '/', apiRoute: '/api', canManage: true, canReadResults: true, isAdmin: false, flagPoints: [], metricSources: [], attributeKeys: {} }
  render(<TestsSurface {...props} />)
  await screen.findByText('Stopped test')
  expect(screen.getByRole('heading', { level: 1, name: 'Tests' })).toBeTruthy()
  for (const [name, href] of [['New test', '/experiments/new'], ['Goals', '/collections/xp-metrics'], ['View results', '/experiments/123/results'], ['Stopped test', '/experiments/123/results']]) {
    expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href)
  }
})

test('empty groups are hidden and Goals is hidden for non-managers', async () => {
  fetchData([{ id: 'one', name: 'Only draft', kind: 'flag', status: 'draft' }])
  render(<TestsHome adminRoute="/control" apiRoute="/api" canManage={false} />)
  await screen.findByText('Only draft')
  expect(screen.getAllByRole('region')).toEqual([screen.getByRole('region', { name: 'Draft' })])
  expect(screen.queryByRole('link', { name: 'Goals' })).toBeNull()
  expect(screen.queryByText('Archived')).toBeNull()
  expect(screen.getByRole('searchbox', { name: 'Search tests' })).toBeTruthy()
})
test('compact rows show all health labels, sentences and custom-route links', async () => {
  fetchData([
    { id: 'red', name: 'Data trouble', kind: 'block', status: 'running', analysis: { plannedDurationDays: 28 } },
    { id: 'amber', name: 'Past end', kind: 'flag', status: 'running', analysis: { plannedDurationDays: 28 } },
    { id: 'green', name: 'Healthy test', kind: 'flag', status: 'running', analysis: { plannedDurationDays: 28 } },
    { id: 'ready', name: 'Ready test', kind: 'flag', status: 'draft' },
    { id: 'next', name: 'Setup test', kind: 'flag', status: 'draft' },
    { id: 'decided', name: 'Decided test', kind: 'flag', status: 'decided', decidedAt: new Date(2026, 9, 12, 19, 30).toISOString(), arms: [{ key: 'variantA', label: 'Short form' }], decision: { winnerArm: 'variantA' } },
    { id: 'old', name: 'Archived test', kind: 'flag', status: 'archived' },
  ], {
    red: { days: 2, exposures: 30, verdict: { code: 'data-problem', headline: 'Extra verdict' } },
    amber: { days: 31, exposures: 2940, verdict: { code: 'collecting', headline: 'Collecting detail' } },
    green: { days: 9, exposures: 1204, verdict: { code: 'collecting', headline: 'Collecting detail' } },
    ready: { ready: true },
  })
  const { container } = render(<TestsHome adminRoute="/control" apiRoute="/api" canManage />)
  await screen.findByText('Data trouble')
  expect(container.querySelectorAll('.xp-tests-health')).toHaveLength(2)
  expect(container.querySelector('.xp-tests-health--red')).toBeTruthy()
  expect(container.querySelector('.xp-tests-health--amber')).toBeTruthy()
  expect(screen.queryByText('On track')).toBeNull()
  const attention = within(screen.getByRole('region', { name: 'Needs attention' }))
  expect(attention.getByRole('link', { name: 'Past end' })).toBeTruthy()
  expect(screen.getByText('Day 28 of 28 · 2,940 people so far')).toBeTruthy()
  expect(screen.getByText('Day 10 of 28 · 1,204 people so far')).toBeTruthy()
  expect(screen.queryByText('Collecting detail')).toBeNull()
  expect(screen.getByText('Decided Oct 12, 2026: Short form')).toBeTruthy()
  expect(screen.getByText('Next: Review setup')).toBeTruthy()
  for (const [name, id, action, suffix] of [
    ['Data trouble', 'red', 'View results', '/results'],
    ['Setup test', 'next', 'Continue setup', ''], ['Decided test', 'decided', 'View results', '/results'],
    ['Archived test', 'old', 'View results', '/results'],
  ] as const) {
    const link = screen.getByText(name).closest('a')!
    expect(link.getAttribute('href')).toBe(`/control/experiments/${id}${suffix}`)
    expect(within(link.closest('article')!).getByText(action).getAttribute('href')).toBe(link.getAttribute('href'))
  }
  expect(within(screen.getByText('Ready test').closest('article')!).getByRole('button', { name: 'Start' })).toBeTruthy()
  expect(container.querySelector('details')!.open).toBe(false)
  expect(screen.getByRole('link', { name: 'Goals' }).getAttribute('href')).toBe('/control/collections/xp-metrics')
})

test('home renders shared readiness sentences, context and safe fallback copy', async () => {
  const secret = 'pg: password=hunter2'
  const rows = [
    ['goal', 'draft', 'no-primary-metric', { message: secret }, 'Next: Choose a goal.'],
    ['placement', 'stopped', 'no-placements', secret, 'Next: This test needs a block on a page. Add it to a Test block.'],
    ['length', 'draft', 'no-planned-duration', secret, 'Next: Choose how long to run it.'],
    ['versions', 'draft', 'weights-total', { message: secret }, 'Next: Fix the versions: check the group settings.'],
    ['raw-versions', 'draft', 'weights-total', secret, 'Next: Fix the versions: check the group settings.'],
    ['unknown', 'draft', 'future-check', secret, 'Next: Review setup'],
    ['missing', 'stopped', undefined, undefined, 'Next: Review setup'],
    ['parameter', 'draft', 'flag-params-invalid', [{ arm: 'variantA', field: 'show' }], 'Next: Set a value for Show the form on Short form.'],
    ['people', 'stopped', 'unit-source-mismatch', undefined, "Next: This goal can't be measured for signed-in users. Choose another goal."],
  ] as const
  fetchData(rows.map(([id, status]) => ({ id, name: id, status, kind: 'flag', unitType: 'user', flagPoint: 'form',
    arms: [{ key: 'variantA', label: 'Short form', kind: 'variant', weight: 50 }] })),
  Object.fromEntries(rows.map(([id, , code, detail]) => [id, { ready: false, ...(code ? { next: { code, detail } } : {}) }])))
  const props: TestsSurfaceProps = { route: 'home', adminRoute: '/admin', apiRoute: '/api', canManage: true, canReadResults: true,
    isAdmin: false, metricSources: [], attributeKeys: {},
    flagPoints: [{ id: 'form', label: 'Form', params: { show: { type: 'checkbox', label: 'Show the form' } }, defaultParams: { show: true }, effectiveDefaults: { show: true } }] }
  const { container } = render(<TestsSurface {...props} />)
  await screen.findByText('goal')
  for (const [id, , , , sentence] of rows) {
    expect(within(screen.getByRole('link', { name: id }).closest('article')!).getByText(sentence)).toBeTruthy()
  }
  expect(container.textContent).not.toContain(secret)
  expect(container.textContent).not.toContain('future-check')
  expect(container.textContent).not.toContain('finish setting up')
})

test('stable paging renders a repeated test once and keeps newest activity first within groups', async () => {
  const older = { id: 'a', name: 'Older draft', kind: 'flag', status: 'draft', updatedAt: '2026-11-01T00:00:00Z' }
  const newest = { id: 'b', name: 'Newest draft', kind: 'flag', status: 'draft', updatedAt: '2026-11-03T00:00:00Z' }
  const middle = { id: 'c', name: 'Middle draft', kind: 'flag', status: 'draft', updatedAt: '2026-11-02T00:00:00Z' }
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('/summary?')) return new Response('{}')
    const params = new URL(url, 'https://example.test').searchParams
    expect(params.get('sort')).toBe('id')
    const first = params.get('page') === '1'
    return new Response(JSON.stringify({ docs: first ? [older, newest] : [{ ...older, name: 'Repeated draft' }, middle], hasNextPage: first }))
  })
  vi.stubGlobal('fetch', fetch)
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  await screen.findByText('Middle draft')
  expect(screen.getAllByRole('article').map(row => row.querySelector('a')?.textContent)).toEqual(['Newest draft', 'Middle draft', 'Older draft'])
  expect(screen.queryByText('Repeated draft')).toBeNull()
  expect(fetch.mock.calls[2]?.[0]).toBe('/api/xp/experiments/summary?ids=b,c,a')
})

test.each(['known', 'unknown', 'failed'])('home resolves asymmetric goal names in one id-filtered request (%s)', async kind => {
  const docs = [{ id: 1, name: 'First', status: 'draft', kind: 'block' }, { id: 2, name: 'Second', status: 'stopped', kind: 'block' }]
  const summaries = { 1: { next: { code: 'goal-in-some-versions', detail: [{ metricId: 7 }, { metricId: 8 }] } },
    2: { next: { code: 'goal-in-some-versions', detail: [{ metricId: 8 }] } } }
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url.includes('/summary?')) return new Response(JSON.stringify(summaries))
    if (url.includes('/xp-metrics?')) return new Response(JSON.stringify({ docs: kind === 'known' ? [{ id: 7, name: 'Hero clicks' }, { id: 8, name: 'Join clicks' }] : [] }), { status: kind === 'failed' ? 403 : 200 })
    return new Response(JSON.stringify({ docs }))
  })
  vi.stubGlobal('fetch', fetch)
  render(<TestsHome adminRoute="/admin" apiRoute="/data" canManage />)
  await screen.findByText('First')
  const goalReads = fetch.mock.calls.filter(([url]) => url.includes('/xp-metrics?'))
  expect(goalReads).toHaveLength(1)
  const query = new URL(goalReads[0]![0], 'https://test.local').searchParams
  expect(Object.fromEntries(query)).toEqual({ 'where[id][in]': '7,8', depth: '0', limit: '2' })
  expect(goalReads[0]![1]).toMatchObject({ credentials: 'include' })
  const first = screen.getByText('First').closest('article')!
  expect(first.textContent).toContain(kind === 'known' ? 'Hero clicks appears in some versions' : 'This goal appears in some versions')
  expect(first.textContent).not.toContain('Join clicks')
  expect(first.textContent).not.toContain('metricId')
})
test('home makes no goal-name request when no card needs asymmetric-goal copy', async () => {
  const fetch = fetchData([{ id: 1, name: 'Ready example', kind: 'block', status: 'draft' }], { 1: { ready: true } })
  render(<TestsHome adminRoute="/admin" apiRoute="/data" canManage />)
  await screen.findByText('Ready example')
  expect(fetch.mock.calls.some(([url]) => url.includes('xp-metrics'))).toBe(false)
})


test.each([false, true])('row delete is offered only to managers in guard-allowed states (manage=%s)', async canManage => {
  fetchData(['draft', 'running', 'stopped', 'decided', 'archived'].map(status => ({ id: status, name: `${status} test`, status, kind: 'block' })))
  const view = render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage={canManage} />)
  await screen.findByText('draft test')
  for (const status of ['draft', 'running', 'stopped', 'decided', 'archived']) {
    const row = screen.getByText(`${status} test`).closest('article')!
    const group = row.closest('details')
    if (group) group.open = true
    const trigger = within(row).queryByRole('button', { name: `Actions for ${status} test` })
    expect(!!trigger).toBe(canManage)
    if (trigger) {
      fireEvent.click(trigger)
      expect(!!within(row).queryByRole('menuitem', { name: 'Delete test' })).toBe(['draft', 'archived'].includes(status))
      fireEvent.keyDown(within(row).getByRole('menu'), { key: 'Escape' })
    }
  }
  view.unmount()
})
test('returning after a deletion shows confirmation on the tests list', async () => {
  window.history.replaceState(null, '', '/admin/collections/xp-experiments?other=keep&deleted=done#tests')
  fetchData([])
  render(<TestsHome adminRoute="/admin" apiRoute="/api" />)
  await screen.findByText('Test deleted.')
  expect(window.location.search).toBe('?other=keep')
  expect(window.location.hash).toBe('#tests')
  cleanup()
  render(<TestsHome adminRoute="/admin" apiRoute="/api" />)
  expect(screen.queryByText('Test deleted.')).toBeNull()
  window.history.replaceState(null, '', '/')
})


async function openDeleteMenu(name: string) {
  const row = (await screen.findByText(name)).closest('article')!
  const group = row.closest('details')
  if (group) group.open = true
  fireEvent.click(within(row).getByRole('button', { name: `Actions for ${name}` }))
  return within(row).getByRole('menuitem', { name: 'Delete test' })
}

test.each([200, 404])('deleting a row focuses the pre-mounted live notice (HTTP %s)', async status => {
  const publish = vi.fn()
  vi.stubGlobal('BroadcastChannel', class {
    constructor(private readonly name: string) {}
    postMessage(value: unknown) { publish(this.name, value) }
    close() {}
  })
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => init?.method === 'DELETE' ? Response.json({ id: 1 }, { status })
    : url.endsWith('/delete-impact') ? Response.json({ effect: 'none' })
    : Response.json(url.includes('/summary?') ? {} : { docs: [{ id: 1, name: 'Draft test', kind: 'block', status: 'draft' }] })))
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  const live = screen.getByTestId('delete-notice')
  expect(live.textContent).toBe('')
  fireEvent.click(await openDeleteMenu('Draft test'))
  await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name: 'Delete test' }).disabled).toBe(false))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete test' }))
  await screen.findByText(status === 404 ? 'This test was already deleted.' : 'Test deleted.')
  expect(screen.getByTestId('delete-notice')).toBe(live)
  expect(document.activeElement).toBe(live)
  expect(screen.queryByRole('article')).toBeNull()
  expect(publish.mock.calls).toEqual(status === 200 ? [['xp-test:["/api","1"]', null]] : [])
})

test('a missing test during the delete check is announced in the dialog and removed from the list', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => url.endsWith('/1/delete-impact')
    ? Response.json({ errors: [{ code: 'not-found' }] }, { status: 404 })
    : Response.json(url.includes('/summary?') ? {} : { docs: [
      { id: 1, name: 'Deleted elsewhere', kind: 'block', status: 'draft' },
      { id: 2, name: 'Another draft', kind: 'block', status: 'draft' },
    ] }))
  vi.stubGlobal('fetch', fetch)
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  fireEvent.click(await openDeleteMenu('Deleted elsewhere'))
  const dialog = within(screen.getByRole('dialog'))
  expect((await dialog.findByRole('alert')).textContent).toBe('This test was already deleted.')
  expect(dialog.queryByRole('button', { name: 'Delete test' })).toBeNull()
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('Deleted elsewhere')).toBeNull()
  expect(screen.getByText('Another draft')).toBeTruthy()
  const notice = screen.getByTestId('delete-notice')
  expect(notice.textContent).toBe('This test was already deleted.')
  expect(document.activeElement).toBe(notice)
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
})

test('list loads current delete impact before warning about an archived page winner', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  const fetch = fetchData([{ id: 1, name: 'Archived winner', kind: 'page', status: 'archived', decision: { winnerArm: 'variantA' } }])
  const original = fetch.getMockImplementation()!
  fetch.mockImplementation((url: string) => url.endsWith('/delete-impact') ? Promise.resolve(Response.json({ effect: 'page', winnerPath: '/new', addresses: ['/original'] })) : original(url))
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  fireEvent.click(await openDeleteMenu('Archived winner'))
  expect(new URL(fetch.mock.calls[0]![0], 'https://test.local').searchParams.get('select[decision]')).toBe('true')
  await screen.findByText(/These addresses will change where they send visitors/)
  expect(fetch).toHaveBeenCalledWith('/api/xp/experiments/1/delete-impact', expect.objectContaining({ method: 'GET' }))
})

test.each(['focus', 'delete impact'] as const)('a stale draft row reloads the stopped test after %s', async trigger => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  let status = 'draft'
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/delete-impact')) return Response.json({ errors: [{ code: 'invalid-status' }] }, { status: 409 })
    return Response.json(url.includes('/summary?') ? {} : { docs: [{ id: 1, name: 'Welcome test', kind: 'block', status }] })
  })
  vi.stubGlobal('fetch', fetch)
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  const remove = await openDeleteMenu('Welcome test')
  status = 'stopped'
  if (trigger === 'focus') act(() => window.dispatchEvent(new Event('focus')))
  else {
    fireEvent.click(remove)
    await screen.findByText(API_MESSAGES.deleteInvalidStatus)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Delete test' })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  }
  await screen.findByRole('heading', { name: 'Stopped' })
  expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull()
})

test.each([true, false])('a list refresh does not dismiss an open delete dialog (refresh already started: %s)', async refreshStarted => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  const row = { id: 1, name: 'Welcome test', kind: 'block', status: 'draft' }
  const running = () => Response.json({ docs: [{ ...row, status: 'running' }] })
  let finishRefresh!: (response: Response) => void
  const refresh = new Promise<Response>(resolve => { finishRefresh = resolve })
  let finishImpact!: (response: Response) => void
  const impact = new Promise<Response>(resolve => { finishImpact = resolve })
  let listReads = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/delete-impact')) return (await impact).clone()
    if (url.includes('/summary?')) return Response.json({})
    listReads++
    if (listReads === 1) return Response.json({ docs: [row] })
    return refreshStarted && listReads === 2 ? refresh : running()
  }))
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  const remove = await openDeleteMenu('Welcome test')
  if (refreshStarted) {
    act(() => window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(listReads).toBe(2))
  }
  fireEvent.click(remove)
  if (refreshStarted) await act(async () => { finishRefresh(running()) })
  else act(() => window.dispatchEvent(new Event('focus')))
  expect(screen.getByRole('dialog')).toBeTruthy()
  await act(async () => { finishImpact(Response.json({ errors: [{ code: 'invalid-status' }] }, { status: 409 })) })
  const dialog = within(screen.getByRole('dialog'))
  expect((await dialog.findByRole('alert')).textContent).toBe('You can delete this test after it is archived.')
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull())
})

test('returning to an open draft delete dialog rechecks the visitor impact of an archived winner', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  let status = 'draft'
  let finishImpact!: () => void
  const impact = new Promise<void>(resolve => { finishImpact = resolve })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/delete-impact')) {
      if (status === 'draft') return Response.json({ effect: 'none' })
      await impact
      return Response.json({ effect: 'page', winnerPath: '/new', addresses: ['/original'] })
    }
    return Response.json(url.includes('/summary?') ? {} : { docs: [{ id: 1, name: 'Welcome test', kind: 'page', status }] })
  }))
  render(<TestsHome adminRoute="/admin" apiRoute="/api" canManage />)
  fireEvent.click(await openDeleteMenu('Welcome test'))
  const dialog = within(screen.getByRole('dialog'))
  await dialog.findByText('Deleting this test will not change what visitors see.')
  status = 'archived'
  act(() => window.dispatchEvent(new Event('focus')))
  expect(dialog.queryByText('Deleting this test will not change what visitors see.')).toBeNull()
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Delete test' }).disabled).toBe(true)
  await act(async () => { finishImpact() })
  expect(await dialog.findByText('/original: /new → /original')).toBeTruthy()
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Delete test' }).disabled).toBe(false)
})

test('home route passes the selected content language through list rows to the delete check', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  const fetch = fetchData([{ id: 'draft', name: 'Localized draft', kind: 'block', status: 'draft' }])
  const props: TestsSurfaceProps = { route: 'home', adminRoute: '/admin', apiRoute: '/api', canManage: true, canReadResults: true, isAdmin: false, flagPoints: [], attributeKeys: {}, metricSources: [] }
  const { rerender } = render(<TestsSurface {...props} contentLocale="fr" />)
  await screen.findByText('Localized draft')
  fireEvent.click(await openDeleteMenu('Localized draft'))
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/xp/experiments/draft/delete-impact?locale=fr', expect.objectContaining({ method: 'GET' })))
  rerender(<TestsSurface {...props} contentLocale="en" />)
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/xp/experiments/draft/delete-impact?locale=en', expect.objectContaining({ method: 'GET' })))
})

test('the name link covers the whole row while the row button and menu stay above it', () => {
  const css = readFileSync(fileURLToPath(new NodeURL('../../../src/admin/surface/surface.css', import.meta.url)), 'utf8')
  const rule = (selector: string) => css.split('\n').find(line => line.startsWith(`${selector} {`)) ?? ''
  expect(rule('.xp-tests-row')).toContain('position: relative')
  expect(rule('.xp-tests-row-link::after')).toMatch(/position: absolute; inset: 0/)
  expect(rule('.xp-tests-row .xp-tests-row-action, .xp-tests-row .xp-tests-row-menu-trigger')).toMatch(/position: relative; z-index: 1/)
})

test('a row menu opens inside the screen on phones and keyboard focus rings the whole row', () => {
  const css = readFileSync(fileURLToPath(new NodeURL('../../../src/admin/surface/surface.css', import.meta.url)), 'utf8')
  const rule = (selector: string) => css.split('\n').find(line => line.trim().startsWith(`${selector} {`)) ?? ''
  // Tests: the panel anchors to the row's button group (which starts at the row's edge on phones), not to the 36 px trigger.
  expect(rule('.xp-tests-row-actions')).toContain('position: relative')
  expect(rule('.xp-tests-row-actions .xp-tests-row-menu')).toContain('position: static')
  // Goals: the menu sits alone in its grid cell, which spans the row on phones.
  expect(rule('.xp-tests-row-menu')).toContain('position: relative')
  expect(rule('.xp-tests-row-menu-items')).toContain('width: min(16rem, calc(100vw - 2rem))')
  const phone = css.slice(css.indexOf('@media (max-width: 720px)'), css.indexOf('\n}\n', css.indexOf('@media (max-width: 720px)')))
  expect(phone).toContain('.xp-tests-row-menu-items { inset-inline: 0 auto; }')
  expect(rule('.xp-tests-row-link:focus-visible')).toContain('outline: none')
  expect(rule('.xp-tests-row-link:focus-visible::after')).toContain('outline: 2px solid var(--xp-focus)')
})
