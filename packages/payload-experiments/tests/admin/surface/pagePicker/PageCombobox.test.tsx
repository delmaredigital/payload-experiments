// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { PageCombobox } from '../../../../src/testSurface/surface/pagePicker/PageCombobox.js'
import { props } from '../readiness/fixtures.js'
vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })
const collection = { slug: 'pages', label: 'Pages', contentChecks: true }
const row = (id: number, path: string | null = `/page-${id}`, title = `Page ${id}`, published = false) => ({ id, path, pathKey: path?.replace(/\/$/, '') ?? null, title, published })
const response = (docs: ReturnType<typeof row>[], more = false) => new Response(JSON.stringify({ docs, hasNextPage: more }))
const deferred = () => { let resolve!: (value: Response) => void; const promise = new Promise<Response>(done => { resolve = done }); return { promise, resolve } }
function setup(p = props({ kind: 'page' })) {
  const view = render(<PageCombobox collection={collection} test={p.test} armKey="variantA" apiRoute="/data" />)
  const rerender = () => view.rerender(<PageCombobox collection={collection} test={p.test} armKey="variantA" apiRoute="/data" />)
  return { ...view, p, rerender }
}
const input = () => screen.getByRole('combobox') as HTMLInputElement
const open = () => { input().focus(); fireEvent.click(input()) }
const key = (key: string, altKey = false) => fireEvent.keyDown(input(), { key, altKey })
const active = () => document.getElementById(input().getAttribute('aria-activedescendant') ?? '')
async function search(value: string) {
  vi.useFakeTimers()
  fireEvent.change(input(), { target: { value } })
  await act(async () => vi.advanceTimersByTime(250))
  vi.useRealTimers()
}
test('closed field, popup roles, opening clears query; choice passes metadata and keeps input focus while saving', async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([row(1, '/copy/')]))
  vi.stubGlobal('fetch', fetcher)
  const view = setup()
  expect(input().getAttribute('aria-expanded')).toBe('false')
  expect(input().getAttribute('aria-autocomplete')).toBe('list')
  expect(input().hasAttribute('aria-activedescendant')).toBe(false)
  expect(input().getAttribute('placeholder')).toBe('Choose a page')
  open()
  const list = await screen.findByRole('listbox', { name: 'Page for Short headline' })
  const option = await screen.findByRole('option', { name: /Page 1.*\/copy\// })
  expect(input().value).toBe('')
  expect(input().getAttribute('aria-controls')).toBe(list.id)
  expect(input().getAttribute('aria-expanded')).toBe('true')
  expect(input().hasAttribute('aria-activedescendant')).toBe(false)
  expect([...list.children].every(child => child.getAttribute('role') === 'option')).toBe(true)
  key('ArrowDown'); expect(active()).toBe(option)
  key('Enter')
  expect(view.p.test.choosePage).toHaveBeenCalledWith('variantA', { id: 1, path: '/copy/', title: 'Page 1', published: false })
  view.p.test.saving = 'saving'; view.rerender()
  expect(document.activeElement).toBe(input())
  expect(input().disabled).toBe(false)
  expect(input().readOnly).toBe(true)
  expect(input().getAttribute('aria-disabled')).toBe('true')
  open(); key('ArrowDown')
  expect(screen.queryByRole('listbox')).toBeNull()
})
test('keyboard traversal includes disabled rows; Home and End act only with an active option', async () => {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => response([row(1, null), row(2), row(3)])))
  const view = setup()
  key('ArrowDown', true)
  await screen.findByRole('option', { name: /Page 1/ })
  for (const keyName of ['Home', 'End']) {
    const event = new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true })
    fireEvent(input(), event); expect(event.defaultPrevented).toBe(false)
  }
  const scroll = vi.fn()
  screen.getByRole('option', { name: /Page 1/ }).scrollIntoView = scroll
  key('ArrowDown'); expect(active()?.getAttribute('aria-disabled')).toBe('true')
  expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
  expect(active()?.textContent).toContain('This page has no address yet.')
  key('Enter'); fireEvent.click(active()!)
  expect(view.p.test.choosePage).not.toHaveBeenCalled()
  key('End'); expect(active()?.textContent).toContain('Page 3')
  key('Home'); expect(active()?.textContent).toContain('Page 1')
  key('ArrowDown'); expect(active()?.textContent).toContain('Page 2')
  key('ArrowUp'); expect(active()?.textContent).toContain('Page 1')
  key('ArrowUp', true); expect(input().getAttribute('aria-expanded')).toBe('false')
})
test('focus and visibility refresh coalesce, keep input focus and reject an aborted older response', async () => {
  const old = deferred()
  const fetcher = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(response([row(2)]))
  vi.stubGlobal('fetch', fetcher); setup(); open()
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  fireEvent.focus(window); fireEvent(document, new Event('visibilitychange'))
  await screen.findByRole('option', { name: /Page 2/ })
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(fetcher.mock.calls[0]![1].signal.aborted).toBe(true)
  await act(async () => old.resolve(response([row(1)])))
  expect(screen.queryByRole('option', { name: /Page 1/ })).toBeNull()
  expect(document.activeElement).toBe(input())
  fetcher.mockResolvedValueOnce(response([row(3)]))
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 101)
  fireEvent(document, new Event('visibilitychange'))
  await screen.findByRole('option', { name: /Page 3/ })
})
test('loading, empty and error are siblings of the listbox and Retry reloads from page one', async () => {
  const first = deferred()
  const fetcher = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(response([])).mockResolvedValueOnce(response([row(1)]))
  vi.stubGlobal('fetch', fetcher); setup(); open()
  expect(screen.getByRole('status').textContent).toBe('Loading pages…')
  expect(within(screen.getByRole('listbox')).queryByRole('status')).toBeNull()
  await act(async () => first.resolve(new Response('{}', { status: 500 })))
  expect(within(screen.getByRole('listbox')).queryByRole('alert')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.getByText('There are no pages here yet.')).toBeTruthy())
  fireEvent.focus(window)
  await screen.findByRole('option', { name: /Page 1/ })
  expect(fetcher.mock.calls.every(([url]) => url.includes('page=1'))).toBe(true)
})
test('Escape, Tab and outside click restore the selected display; reopen clears query and refreshes newest pages', async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([row(1)]))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = '/page-1'
  p.test.chosenPages = { variantA: { id: 1, path: '/page-1', title: 'Picked', published: true } }
  setup(p)
  expect(input().value).toBe('Picked · /page-1')
  for (const method of ['Escape', 'Tab', 'outside']) {
    open(); await screen.findByRole('option', { name: /Page 1/ })
    expect(screen.getByRole('option', { name: /Page 1/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('option', { name: /Page 1/ }).querySelector('.xp-page-option-check')).toBeTruthy()
    await search('different')
    await waitFor(() => expect(fetcher.mock.calls.at(-1)![0]).toContain('q=different'))
    if (method === 'outside') fireEvent.pointerDown(document.body); else key(method)
    expect(input().value).toBe('Picked · /page-1')
    expect(input().hasAttribute('aria-activedescendant')).toBe(false)
  }
  open(); await waitFor(() => expect(fetcher.mock.calls.at(-1)![0]).not.toContain('q='))
  expect(input().value).toBe('')
})
test('typing from closed keeps the first character and searches; locked input keeps the search and explains why it is read-only', async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([]))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = ''
  const view = setup(p)
  fireEvent.keyDown(input(), { key: 'w' })
  expect(input().value).toBe('w')
  expect(input().getAttribute('aria-expanded')).toBe('true')
  await waitFor(() => expect(fetcher.mock.calls.at(-1)![0]).toContain('q=w'))
  expect(fetcher).toHaveBeenCalledOnce()
  expect(fetcher.mock.calls[0]![0]).toContain('q=w')
  view.p.test.doc!.status = 'running'; view.rerender()
  expect(input().readOnly).toBe(true)
  expect(input().getAttribute('aria-disabled')).toBe('true')
  expect(input().value).toBe('w')
  expect(screen.queryByRole('listbox')).toBeNull()
})
test('pasting into a closed selected field searches only the pasted text', async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([]))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = '/page-1'
  p.test.chosenPages = { variantA: { id: 1, path: '/page-1', title: 'Picked', published: true } }
  setup(p)
  expect(input().value).toBe('Picked · /page-1')
  fireEvent.paste(input(), { clipboardData: { getData: () => 'pasted' } })
  expect(input().value).toBe('pasted')
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  expect(fetcher.mock.calls[0]![0]).toContain('q=pasted')
})
test('composition input into a closed selected field searches only the inserted text', async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([]))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = '/page-1'
  p.test.chosenPages = { variantA: { id: 1, path: '/page-1', title: 'Picked', published: true } }
  setup(p)
  fireEvent.input(input(), { target: { value: 'Picked · /page-1文' }, data: '文', inputType: 'insertCompositionText', isComposing: true })
  expect(input().value).toBe('文')
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  expect(fetcher.mock.calls[0]![0]).toContain(`q=${encodeURIComponent('文')}`)
})
test('Enter during IME composition leaves the active option unchosen', async () => {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => response([row(1)])))
  const view = setup(); open(); await screen.findByRole('option'); key('ArrowDown')
  const enter = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })
  fireEvent(input(), enter)
  expect(enter.defaultPrevented).toBe(false)
  expect(view.p.test.choosePage).not.toHaveBeenCalled()
  expect(input().getAttribute('aria-expanded')).toBe('true')
  expect(active()?.textContent).toContain('Page 1')
  const safari = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true })
  fireEvent(input(), safari)
  expect(safari.defaultPrevented).toBe(false)
  expect(view.p.test.choosePage).not.toHaveBeenCalled()
  key('Enter')
  expect(view.p.test.choosePage).toHaveBeenCalledOnce()
})
test('saving while open blocks both Enter and click without disabling input', async () => {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => response([row(1)])))
  const view = setup(); open(); await screen.findByRole('option'); key('ArrowDown')
  view.p.test.saving = 'saving'; view.rerender()
  key('Enter'); fireEvent.click(screen.getByRole('option'))
  expect(view.p.test.choosePage).not.toHaveBeenCalled()
  expect(input().disabled).toBe(false)
})
test('chosen metadata wins immediately; mismatched chosen and old/other-collection preflight entries are ignored', async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([row(3, '/new', 'Resolved', true)]))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = '/new/'
  p.test.chosenPages = { variantA: { id: 2, path: '/new', title: 'Clicked', published: true } }
  p.test.preflight!.pagePlacements = [{ arm: 'variantA', collection: 'pages', path: '/old', id: 1, title: 'Old', published: false }]
  const view = setup(p)
  expect(input().value).toBe('Clicked · /new')
  expect(fetcher).not.toHaveBeenCalled()
  p.test.doc!.arms[1]!.pageTarget = '/old'
  view.rerender()
  expect(input().value).toBe('Old · /old · Draft')
  p.test.preflight!.pagePlacements![0]!.collection = 'articles'
  view.rerender()
  expect(input().value).toBe('/old')
  await waitFor(() => expect(input().value).toBe('Resolved · /new'))
})
test.each(['pending', 'empty-title', 'missing', 'failed', 'found'] as const)('exact-path lookup: %s, only once across rerenders and preflight changes', async state => {
  const pending = deferred()
  const fetcher = vi.fn().mockReturnValue(pending.promise)
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = '/copy'
  p.test.preflight!.pagePlacements = [{ arm: 'variantA', collection: 'pages', path: '/copy', id: null, published: false }]
  const view = setup(p)
  expect(input().value).toBe('/copy')
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  expect(fetcher.mock.calls[0]![0]).toBe('/data/xp/pages?collection=pages&path=%2Fcopy')
  if (state !== 'pending') await act(async () => pending.resolve(state === 'failed' ? new Response('{}', { status: 500 }) : response(state === 'missing' ? [] : [row(1, '/copy', state === 'empty-title' ? '' : 'Copy', false)])))
  expect(input().value).toBe(state === 'missing' ? "/copy isn't in Pages. Choose a page." : state === 'found' ? 'Copy · /copy · Draft' : '/copy')
  p.test.preflight = { ...p.test.preflight!, pagePlacements: [] }; view.rerender(); view.rerender()
  expect(fetcher).toHaveBeenCalledOnce()
})
test('lookup key changes abort and ignore late responses; a collection change can show not found', async () => {
  const old = deferred(), next = deferred()
  const fetcher = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise).mockResolvedValueOnce(response([]))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = '/old'
  const view = setup(p)
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  p.test.doc!.arms[1]!.pageTarget = '/new'; view.rerender()
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(fetcher.mock.calls[0]![1].signal.aborted).toBe(true)
  await act(async () => next.resolve(response([row(2, '/new', 'New', true)])))
  await act(async () => old.resolve(response([row(1, '/old', 'Old', true)])))
  expect(input().value).toBe('New · /new')
  view.p.test.chosenPages = {}
  view.rerender()
  view.rerender()
  expect(fetcher).toHaveBeenCalledTimes(2)
  // New collection, same old path: no remembered metadata or matching placement.
  view.unmount()
  render(<PageCombobox collection={{ ...collection, slug: 'articles', label: 'Articles' }} test={p.test} armKey="variantA" apiRoute="/data" />)
  await waitFor(() => expect(input().value).toBe("/new isn't in Articles. Choose a page."))
})

test('StrictMode replay dispatches one usable exact-path lookup', async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([row(1, '/copy', 'Copy', true)]))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = '/copy'
  render(<StrictMode><PageCombobox collection={collection} test={p.test} armKey="variantA" apiRoute="/data" /></StrictMode>)
  await waitFor(() => expect(input().value).toBe('Copy · /copy'))
  expect(fetcher).toHaveBeenCalledOnce()
})
test.each(['found', 'missing'] as const)('interrupted exact-path lookup can be re-enabled for the same key: %s', async state => {
  const old = deferred(), next = deferred()
  const fetcher = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
  vi.stubGlobal('fetch', fetcher)
  const p = props({ kind: 'page' }); p.test.doc!.arms[1]!.pageTarget = '/copy'
  const view = setup(p)
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  p.test.chosenPages = { variantA: { id: 1, path: '/copy', title: 'Chosen', published: true } }; view.rerender()
  expect(fetcher.mock.calls[0]![1].signal.aborted).toBe(true)
  p.test.chosenPages = {}; view.rerender()
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  // The discarded response must not delete the newer attempt's placeholder.
  await act(async () => old.resolve(response([row(1, '/copy', 'Old', true)])))
  expect(input().value).toBe('/copy')
  await act(async () => next.resolve(response(state === 'missing' ? [] : [row(2, '/copy', 'Copy', true)])))
  expect(input().value).toBe(state === 'missing' ? "/copy isn't in Pages. Choose a page." : 'Copy · /copy')
  view.rerender()
  expect(fetcher).toHaveBeenCalledTimes(2)
})
test('deleting a query back to the previous search during debounce reloads rather than remaining empty', async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([row(1)]))
  vi.stubGlobal('fetch', fetcher); setup(); open()
  await screen.findByRole('option')
  await search('a')
  await waitFor(() => expect(fetcher.mock.calls.at(-1)![0]).toContain('q=a'))
  fireEvent.change(input(), { target: { value: 'ab' } })
  fireEvent.change(input(), { target: { value: 'a' } })
  await screen.findByRole('option')
  expect(screen.queryByText('Loading pages…')).toBeNull()
})


function blockPicker() {
  return <PageCombobox collection={{ slug: 'pages', label: 'Pages', editors: ['blocks', 'puck'] }}
    apiRoute="/data/" contentLocale="en" standalone />
}
const blockRow = (id: number, path: string, status: 'published' | 'draft' | 'changed' = 'published') => ({
  ...row(id, path, 'Thank You', status !== 'draft'), address: path, status,
  editor: 'blocks', editorUrl: `/editor/${id}`, updatedAt: '2026-12-01T10:00:00Z',
})

test('block search focuses on arrival, distinguishes duplicate titles, and moves keyboard focus through real editor links', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T12:00:00Z'))
  vi.stubGlobal('fetch', vi.fn(async () => response([blockRow(1, '/register', 'changed'), blockRow(2, '/donate', 'draft'), blockRow(3, '/public')])))
  render(blockPicker())
  const search = screen.getByRole('searchbox', { name: 'Search pages' })
  expect(document.activeElement).toBe(search)
  const first = await screen.findByRole('link', { name: /Thank You.*\/register.*Changed.*2 hours ago.*Page editor/ })
  const next = screen.getByRole('link', { name: /Thank You.*\/donate.*Draft/ })
  expect(screen.getByRole('link', { name: /Thank You.*\/public.*Published/ })).toBeTruthy()
  expect(screen.getByText('Published').classList.contains('xp-ui-status')).toBe(false)
  for (const status of ['Changed', 'Draft']) expect(screen.getByText(status).classList.contains('xp-ui-status')).toBe(true)
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(first)
  fireEvent.keyDown(first, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(next)
  expect(next.getAttribute('href')).toBe('/editor/2')
  expect(next.tabIndex).toBe(0)
  expect(fireEvent.keyDown(next, { key: 'Enter' })).toBe(true)
  fireEvent.keyDown(next, { key: 'ArrowUp' })
  fireEvent.keyDown(first, { key: 'ArrowUp' })
  expect(document.activeElement).toBe(search)
})

test('search debounces, encodes the query, and aborts the older page before requesting a new one', async () => {
  vi.useFakeTimers()
  const initial = deferred()
  const fetcher = vi.fn().mockReturnValueOnce(initial.promise).mockResolvedValueOnce(response([]))
  vi.stubGlobal('fetch', fetcher)
  render(<StrictMode>{blockPicker()}</StrictMode>)
  await act(async () => {})
  expect(fetcher).toHaveBeenCalledOnce()
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'Donation' } })
  expect(fetcher.mock.calls[0]![1].signal.aborted).toBe(true)
  await act(async () => vi.advanceTimersByTime(200))
  fireEvent.change(search, { target: { value: '/Café + A&B?' } })
  await act(async () => vi.advanceTimersByTime(249))
  expect(fetcher).toHaveBeenCalledOnce()
  await act(async () => vi.advanceTimersByTime(1))
  expect(fetcher.mock.calls[1]![0]).toBe('/data/xp/pages?collection=pages&q=%2FCaf%C3%A9+%2B+A%26B%3F&page=1&mode=block&locale=en')
  expect(fetcher.mock.calls[1]![1].credentials).toBe('include')
  expect(screen.getByText('No pages match “/Café + A&B?”.')).toBeTruthy()
  await act(async () => initial.resolve(response([blockRow(1, '/old')])))
  expect(screen.queryByRole('link')).toBeNull()
})

test('one results page at a time with a visible count, no prefetch and no accumulation', async () => {
  const second = deferred()
  const makePage = (first: number) => new Response(JSON.stringify({
    docs: Array.from({ length: 20 }, (_, index) => blockRow(first + index, `/page-${first + index}`)),
    totalDocs: 3000, pagingCounter: first, hasNextPage: true,
  }))
  const fetcher = vi.fn().mockResolvedValueOnce(makePage(1)).mockReturnValueOnce(second.promise).mockResolvedValueOnce(makePage(1))
  vi.stubGlobal('fetch', fetcher)
  const view = render(blockPicker())
  await screen.findByText('1–20 of 3,000 pages')
  expect(screen.getAllByRole('link')).toHaveLength(20)
  expect(fetcher).toHaveBeenCalledOnce()
  const next = screen.getByRole('button', { name: 'Next page' })
  fireEvent.click(next); fireEvent.click(next)
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(fetcher.mock.calls[1]![0]).toContain('page=2')
  expect(view.container.querySelector('.xp-page-skeleton')).toBeTruthy()
  expect(screen.queryByRole('link')).toBeNull()
  await act(async () => second.resolve(makePage(21)))
  expect(screen.getByText('21–40 of 3,000 pages')).toBeTruthy()
  expect(screen.getAllByRole('link')).toHaveLength(20)
  expect(screen.queryByRole('link', { name: /\/page-1\b/ })).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Previous page' }))
  await screen.findByText('1–20 of 3,000 pages')
  expect(fetcher.mock.calls[2]![0]).toContain('page=1')
})

test('block browsing retries the same page after a failure and explains an empty collection', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 500 })).mockResolvedValueOnce(response([]))
  vi.stubGlobal('fetch', fetcher)
  render(blockPicker())
  expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load pages.")
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByText('There are no pages here yet.')
  expect(fetcher.mock.calls[0]![0]).toBe(fetcher.mock.calls[1]![0])
})

test('the shared picker prompts for a narrower search when the paging limit disables Next', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(response([blockRow(1, '/first')], true))
    .mockResolvedValueOnce(new Response(JSON.stringify({
      docs: [blockRow(2, '/last-visible')], hasNextPage: false, pageLimitReached: true,
    }))))
  render(blockPicker())
  await screen.findByRole('link')
  expect(screen.queryByText('Search to narrow the list.')).toBeNull()
  const next = screen.getByRole<HTMLButtonElement>('button', { name: 'Next page' })
  fireEvent.click(next)
  await screen.findByText('Search to narrow the list.')
  expect(next.disabled).toBe(true)
})
