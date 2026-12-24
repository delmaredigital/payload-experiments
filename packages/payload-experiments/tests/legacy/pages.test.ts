import { expect, test, vi } from 'vitest'
import { handlePages } from '../../src/endpoints/pages.js'
import { buildEndpoints } from '../../src/endpoints/index.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'
import { sampleOptions } from '../collections/fixtures.js'

function config(fields: Record<string, unknown>[], drafts = true) {
  return { routes: { admin: '/control', api: '/data' }, collections: [
    { slug: 'pages', admin: { useAsTitle: 'title' }, fields, versions: drafts ? { drafts: true } : false },
  ] }
}
const titleAndAddress = [{ name: 'title', type: 'text' }, { name: 'path', type: 'text' }, { name: 'slug', type: 'text' }]
const pickerURL = (query: string) => `https://host/data/xp/pages?collection=pages&${query}`

test('block search and status use bounded published IDs, a latest page and metadata-only live status', async () => {
  const updatedAt = '2026-12-02T12:00:00Z'
  const find = vi.fn()
    .mockResolvedValueOnce({ docs: [{ id: 3 }] })
    .mockResolvedValueOnce({ docs: [
      { id: 3, title: 'Pay It Forward', slug: 'appeal', _status: 'draft', updatedAt, secret: 'never expose' },
      { id: 2, title: 'Pay It Forward', slug: 'fund', _status: 'draft', updatedAt },
      { id: 1, title: 'Pay It Forward', slug: 'give', _status: 'published', updatedAt },
    ], hasNextPage: true, totalDocs: 2300, pagingCounter: 21 })
    .mockResolvedValueOnce({ docs: [{ id: 3, _status: 'published' }] })
  const payload = fakePayload({ config: config(titleAndAddress), overrides: { find } })
  const req = fakeReq({ payload, user: { id: 1 }, url: pickerURL('mode=block&page=2&q=%2Fpay-it-forward') })
  const options = { ...sampleOptions(), puck: { enabled: true, collections: ['pages'] } }
  const response = await handlePages(req, { options })
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(await response.json()).toEqual({ docs: [
    { id: 3, title: 'Pay It Forward', path: null, pathKey: null, address: 'appeal', status: 'changed', published: true, editor: 'puck', editorUrl: '/control/collections/pages/3', updatedAt },
    { id: 2, title: 'Pay It Forward', path: null, pathKey: null, address: 'fund', status: 'draft', published: false, editor: 'puck', editorUrl: '/control/collections/pages/2', updatedAt },
    { id: 1, title: 'Pay It Forward', path: null, pathKey: null, address: 'give', status: 'published', published: true, editor: 'puck', editorUrl: '/control/collections/pages/1', updatedAt },
  ], hasNextPage: true, totalDocs: 2300, pagingCounter: 21 })
  expect(find.mock.calls).toEqual([
    [{ collection: 'pages', req, overrideAccess: false, depth: 0, draft: false,
      where: { and: [{ _status: { equals: 'published' } },
        { or: [{ title: { like: '/pay-it-forward' } }, { path: { like: '/pay-it-forward' } }, { slug: { like: 'pay-it-forward' } }] }] },
      select: { id: true }, pagination: false, sort: '-id', limit: 20_001 }],
    [{ collection: 'pages', req, overrideAccess: false, depth: 0, draft: true, sort: ['-updatedAt', '-id'], limit: 20, page: 2,
      where: { or: [{ title: { like: '/pay-it-forward' } }, { path: { like: '/pay-it-forward' } }, { slug: { like: 'pay-it-forward' } }, { id: { in: [3] } }] },
      select: { title: true, path: true, slug: true, updatedAt: true, _status: true } }],
    [{ collection: 'pages', req, overrideAccess: false, depth: 0, draft: false, limit: 20,
      where: { id: { in: [3, 2] }, _status: { equals: 'published' } }, select: { _status: true } }],
  ])
})

test('whole-page search can find the published path of a changed page and still shows its new draft address', async () => {
  const findByPath = vi.fn(async () => ({ id: 3, published: true }))
  const find = vi.fn()
    .mockResolvedValueOnce({ docs: [] })
    .mockResolvedValueOnce({ docs: [{ id: 3, title: 'New title', path: '/new/', _status: 'draft' }] })
    .mockResolvedValueOnce({ docs: [{ id: 3, title: 'Live title', path: '/live/', _status: 'published' }] })
  const payload = fakePayload({ config: config(titleAndAddress), overrides: { find } })
  const req = fakeReq({ payload, url: pickerURL('q=%2Flive%2F') })
  const options = { ...sampleOptions(), pages: { collections: [{
    slug: 'pages', pathOf: (doc: Record<string, unknown>) => String(doc.path), findByPath,
  }] } }
  expect(await (await handlePages(req, { options })).json()).toMatchObject({
    docs: [{ id: 3, path: '/live/', pathKey: '/live', title: 'New title', address: '/live/', draftAddress: '/new/', published: true, status: 'changed' }],
  })
  expect(findByPath).toHaveBeenCalledWith('/live/', req)
  expect(find.mock.calls[1]![0].where.or).toContainEqual({ id: { equals: 3 } })
})

test('filters out hidden, virtual and unreadable fields without breaking searchable titles', async () => {
  const read = vi.fn(() => false)
  const find = vi.fn(async () => ({ docs: [], hasNextPage: false, totalDocs: 0 }))
  const payload = fakePayload({ config: config([
    { name: 'title', type: 'text' }, { name: 'path', type: 'text', hidden: true },
    { name: 'slug', type: 'text', virtual: true }, { name: 'pageSegment', type: 'text', access: { read } },
  ], false), overrides: { find } })
  const req = fakeReq({ payload, url: pickerURL('mode=block&q=Welcome') })
  const options = { ...sampleOptions(), puck: { enabled: true, collections: ['pages'] } }
  await handlePages(req, { options })
  expect(find).toHaveBeenCalledWith(expect.objectContaining({ where: { title: { like: 'Welcome' } } }))
  expect(read).toHaveBeenCalledWith({ req, collection: payload.config.collections[0] })
})

test('block-only eligibility uses the latest document and retains paging for sparse results', async () => {
  const appliesTo = vi.fn((doc: Record<string, unknown>) => doc.editor === 'blocks')
  const editorUrl = vi.fn(({ doc }: { doc?: Record<string, unknown> }) => doc?.editorPath as string)
  const find = vi.fn(async () => ({ docs: [
    { id: 'a', title: 'Alpha', editor: 'other' },
    { id: 'b', title: 'Beta', editor: 'blocks', editorPath: '/edit/b' },
  ], hasNextPage: true, totalDocs: 400 }))
  const payload = fakePayload({ config: config(titleAndAddress, false), overrides: { find } })
  const req = fakeReq({ payload, url: pickerURL('mode=block&page=3') })
  const options = { ...sampleOptions(), puck: { enabled: false, collections: ['pages'] },
    blocks: { collections: [{ slug: 'pages', field: 'layout', appliesTo }] }, admin: { editorUrl } }
  const result = await (await handlePages(req, { options })).json()
  expect(result).toMatchObject({ docs: [{ id: 'b', editor: 'blocks', editorUrl: '/edit/b' }], hasNextPage: true })
  expect(result).not.toHaveProperty('totalDocs')
  expect(appliesTo).toHaveBeenCalledTimes(2)
  expect(editorUrl).toHaveBeenCalledOnce()
  expect(find).toHaveBeenCalledOnce()
})

test('a throwing host editor URL falls back for that row and keeps the other picker rows', async () => {
  const editorUrl = vi.fn(({ id }: { id: string | number }) => {
    if (id === 1) throw new Error('Missing editor data')
    return '/edit/2'
  })
  const find = vi.fn(async () => ({ docs: [{ id: 1, title: 'First' }, { id: 2, title: 'Second' }], hasNextPage: false }))
  const payload = fakePayload({ config: config(titleAndAddress, false), overrides: { find } })
  const req = fakeReq({ payload, url: pickerURL('mode=block') })
  const options = { ...sampleOptions(), puck: { enabled: true, collections: ['pages'] }, admin: { editorUrl } }
  const response = await handlePages(req, { options })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ docs: [
    { id: 1, editorUrl: '/control/collections/pages/1' },
    { id: 2, editorUrl: '/edit/2' },
  ] })
})

test('Puck is enabled by default for registered collections and preserves the block picker count', async () => {
  const find = vi.fn(async () => ({ docs: [{ id: 1, title: 'Puck page' }], hasNextPage: false, totalDocs: 1, pagingCounter: 1 }))
  const payload = fakePayload({ config: config(titleAndAddress, false), overrides: { find } })
  const req = fakeReq({ payload, url: pickerURL('mode=block') })
  const options = { ...sampleOptions(), puck: { enabled: true, collections: ['pages'] },
    blocks: { collections: [{ slug: 'pages', field: 'layout', appliesTo: () => false }] } }
  // Exercise the runtime default even though the TypeScript option requires the flag.
  Reflect.deleteProperty(options.puck, 'enabled')
  expect(await (await handlePages(req, { options })).json()).toMatchObject({
    docs: [{ id: 1, editor: 'puck' }], totalDocs: 1, pagingCounter: 1,
  })
})

test.each([
  { page: 999, hasNextPage: true, capped: false },
  { page: 1000, hasNextPage: false, capped: false },
  { page: 1000, hasNextPage: true, capped: true },
])('the paging limit is signaled only when it blocks more results ($page, $hasNextPage)', async ({ page, hasNextPage, capped }) => {
  const find = vi.fn(async () => ({ docs: [], hasNextPage }))
  const payload = fakePayload({ config: config(titleAndAddress, false), overrides: { find } })
  const req = fakeReq({ payload, url: pickerURL(`mode=block&page=${page}`) })
  const options = { ...sampleOptions(), puck: { enabled: true, collections: ['pages'] } }
  expect(await (await handlePages(req, { options })).json()).toEqual({
    docs: [], hasNextPage: hasNextPage && !capped, ...(capped ? { pageLimitReached: true } : {}),
  })
})

test('block browsing refuses unregistered collections and shares the REST route manager access gate', async () => {
  const find = vi.fn()
  const payload = fakePayload({ config: config(titleAndAddress), overrides: { find } })
  const options = { ...sampleOptions(), access: { manage: () => false }, puck: { enabled: true, collections: ['pages'] } }
  const endpoint = buildEndpoints({ options }).find(route => route.path === '/xp/pages')!
  expect((await endpoint.handler(fakeReq({ payload, url: pickerURL('mode=block'), user: { id: 1 } }))).status).toBe(403)
  await expect(handlePages(fakeReq({ payload, url: 'https://host/data/xp/pages?collection=users&mode=block' }), { options })).rejects.toMatchObject({ code: 'unknown-collection' })
  expect(find).not.toHaveBeenCalled()
})
