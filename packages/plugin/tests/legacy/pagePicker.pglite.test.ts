import { PGlite } from '@electric-sql/pglite'
import { postgresAdapter, type PostgresAdapter } from '@payloadcms/db-postgres'
import { pushSchema } from 'drizzle-kit/api'
import { drizzle } from 'drizzle-orm/pglite'
import { BasePayload, buildConfig, type TypeWithID } from 'payload'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { buildEndpoints } from '../../src/endpoints/index.js'
import type { ExperimentsPageCollection, ResolvedOptions } from '../../src/types/contracts.js'
import { sampleOptions } from '../collections/fixtures.js'
import { fakeReq } from '../_fakes/req.js'

const findByPath = vi.fn<ExperimentsPageCollection['findByPath']>(async () => null)
const blockOptions: ResolvedOptions = { ...sampleOptions(), puck: { enabled: true, collections: ['pages'] } }
const options: ResolvedOptions = { ...blockOptions,
  pages: { collections: [{ slug: 'pages', pathOf: (doc: Record<string, unknown>) => `/${doc.slug}`, findByPath }] } }
let client: PGlite
let payload: BasePayload
let original: TypeWithID
let draftOnly: TypeWithID

beforeAll(async () => {
  client = new PGlite()
  payload = await new BasePayload().init({
    config: buildConfig({
      secret: 'test-only',
      db: postgresAdapter({ pool: {}, transactionOptions: false, push: false }),
      collections: [{ slug: 'pages', admin: { useAsTitle: 'title' }, versions: { drafts: true },
        access: { read: ({ req }) => req.user?.id === 2 ? { _status: { equals: 'published' } } : Boolean(req.user) },
        fields: [{ name: 'title', type: 'text', required: true }, { name: 'slug', type: 'text', required: true }, { name: 'body', type: 'text' }],
      }],
      typescript: { autoGenerate: false },
    }),
    disableDBConnect: true,
    disableOnInit: true,
  })
  const adapter = payload.db as unknown as PostgresAdapter
  const db = drizzle(client, { schema: adapter.schema })
  const push = await pushSchema(adapter.schema, drizzle(client))
  await push.apply()
  Object.assign(adapter, { drizzle: db })
  adapter.resolveInitializing()

  original = await payload.create({ collection: 'pages', data: { title: 'Thank You', slug: 'published', _status: 'published' } })
  draftOnly = await payload.create({ collection: 'pages', draft: true, data: { title: 'Thank You', slug: 'draft-only', body: 'Long page body' } })
  await payload.update({ collection: 'pages', id: original.id, draft: true, data: { title: 'New Title', slug: 'renamed', _status: 'draft' } })
}, 30_000)

afterAll(async () => { await client?.close() })

async function browse(query: string, user: number, pickerOptions: ResolvedOptions = options) {
  const endpoint = buildEndpoints({ options: pickerOptions }).find(route => route.path === '/xp/pages')!
  const req = fakeReq({ payload, user: { id: user }, url: `https://example.test/api/xp/pages?collection=pages&${query}` })
  const response = await endpoint.handler(req)
  expect(response.status).toBe(200)
  return response.json()
}

test('the manager can search the latest draft or the published title and address', async () => {
  expect(await browse('mode=block&q=Thank+You', 1)).toMatchObject({ totalDocs: 2, docs: expect.arrayContaining([
    expect.objectContaining({ id: original.id, title: 'New Title', address: '/renamed', status: 'changed', updatedAt: expect.any(String) }),
    expect.objectContaining({ id: draftOnly.id, address: '/draft-only', status: 'draft' }),
  ]) })
  for (const query of ['q=New+Title', 'q=%2Frenamed', 'q=published']) {
    expect(await browse(query, 1)).toMatchObject({
      totalDocs: 1, docs: [{ id: original.id, path: '/published', draftAddress: '/renamed', status: 'changed' }],
    })
  }
})

test('a manager scoped to published rows finds the live title without draft metadata', async () => {
  expect(await browse('q=Thank+You', 2)).toMatchObject({
    totalDocs: 1, docs: [{ id: original.id, path: '/published', title: 'Thank You', status: 'published' }],
  })
  expect(await browse('q=New+Title', 2)).toMatchObject({ totalDocs: 0, docs: [] })
})

test('block browsing works with selected metadata and no whole-page registration or callbacks', async () => {
  expect(await browse('mode=block&q=draft-only', 1, blockOptions)).toEqual({
    docs: [{ id: draftOnly.id, title: 'Thank You', address: 'draft-only', status: 'draft', published: false, path: null, pathKey: null,
      updatedAt: expect.any(String), editor: 'puck', editorUrl: `/admin/collections/pages/${draftOnly.id}` }],
    hasNextPage: false, totalDocs: 1, pagingCounter: 1,
  })
})

test('a generated findByPath hit joins the same results as a regular field match', async () => {
  findByPath.mockResolvedValueOnce({ id: original.id, published: true })
  expect(await browse('q=%2Fdraft-only', 1)).toMatchObject({ totalDocs: 2, docs: expect.arrayContaining([
    expect.objectContaining({ id: original.id, path: '/published', status: 'changed' }),
    expect.objectContaining({ id: draftOnly.id, path: '/draft-only', status: 'draft' }),
  ]) })
  const [path, req] = findByPath.mock.lastCall!
  expect(path).toBe('/draft-only')
  expect(req.user?.id).toBe(1)
})
