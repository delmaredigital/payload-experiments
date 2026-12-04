import { PGlite } from '@electric-sql/pglite'
import { postgresAdapter, type PostgresAdapter } from '@payloadcms/db-postgres'
import { pushSchema } from 'drizzle-kit/api'
import { drizzle } from 'drizzle-orm/pglite'
import { BasePayload, buildConfig, type TypeWithID } from 'payload'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { buildEndpoints } from '../../src/endpoints/index.js'
import { handlePlacementStatus } from '../../src/endpoints/placementStatus.js'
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
      localization: { locales: ['en', 'fr', 'de', 'es'], defaultLocale: 'en', fallback: true },
      collections: [{ slug: 'pages', admin: { useAsTitle: 'title' }, versions: { drafts: true },
        access: { read: ({ req }) => req.user?.id === 2 ? { _status: { equals: 'published' } } : Boolean(req.user) },
        fields: [{ name: 'title', type: 'text', required: true }, { name: 'slug', type: 'text', required: true }, { name: 'body', type: 'text' }],
      }, {
        slug: 'localized-pages', versions: { drafts: true },
        access: { read: () => true },
        fields: [{ name: 'slug', type: 'text', localized: true }],
      }, {
        slug: 'xp-experiments', access: { read: () => true },
        fields: [{ name: 'kind', type: 'text' }],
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

  original = await payload.create({ collection: 'pages', overrideAccess: true, data: { title: 'Thank You', slug: 'published', _status: 'published' } })
  draftOnly = await payload.create({ collection: 'pages', overrideAccess: true, draft: true, data: { title: 'Thank You', slug: 'draft-only', body: 'Long page body' } })
  await payload.update({ collection: 'pages', overrideAccess: true, id: original.id, draft: true, data: { title: 'New Title', slug: 'renamed', _status: 'draft' } })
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

test('placement status and picker paths follow each language’s stored publication history', async () => {
  const collection = 'localized-pages'
  const localizedOptions = { ...options, pages: { collections: [{ ...options.pages!.collections[0]!, slug: collection,
    pathOf: (doc: Record<string, unknown>) => typeof doc.slug === 'string' ? `/${doc.slug}` : null }] } }
  const { id } = await payload.create({ collection, overrideAccess: true, locale: 'en', draft: true, data: { slug: 'created-en', _status: 'draft' } })
  await payload.update({ collection, overrideAccess: true, id, locale: 'fr', data: { slug: 'live-fr', _status: 'published' } })
  await payload.update({ collection, overrideAccess: true, id, locale: 'de', data: { slug: 'formerly-live-de', _status: 'published' } })
  await payload.update({ collection, overrideAccess: true, id, locale: 'de', data: { _status: 'draft' } })
  for (const locale of ['en', 'fr', 'de']) {
    await payload.update({ collection, overrideAccess: true, id, locale, draft: true, data: { slug: `renamed-${locale}`, _status: 'draft' } })
  }
  const paths = { en: '/renamed-en', fr: '/live-fr', de: '/formerly-live-de' }
  for (const locale of ['en', 'fr', 'de', 'all'] as const) {
    const req = fakeReq({ payload, body: JSON.stringify({ docs: [{ collection, id }] }) })
    req.locale = locale
    req.fallbackLocale = false
    const response = await handlePlacementStatus(req, { options: localizedOptions })
    expect((await response.json()).docs[`${collection}:${id}`]).toEqual(locale === 'all'
      ? { path: paths.en, pathsByLocale: { ...paths, es: null }, tests: [] } : { path: paths[locale], tests: [] })
  }

  const picker = buildEndpoints({ options: localizedOptions }).find(route => route.path === '/xp/pages')!
  const pick = async (locale: string, query = '') => {
    const req = fakeReq({ payload, user: { id: 1 }, url: `https://example.test/api/xp/pages?collection=${collection}${query}` })
    req.locale = locale
    const response = await picker.handler(req)
    expect(response.status).toBe(200)
    return response.json()
  }
  for (const locale of ['en', 'fr', 'de'] as const) {
    expect((await pick(locale)).docs).toEqual([expect.objectContaining({ id, path: paths[locale], published: locale === 'fr' })])
  }
  for (const locale of ['en', 'de'] as const) {
    expect((await pick(locale, `&path=${paths[locale]}`)).docs).toEqual([expect.objectContaining({ id, path: paths[locale], published: false })])
  }
  expect((await pick('en', '&q=created-en')).docs).toEqual([])
  expect((await pick('de', '&path=/renamed-de')).docs).toEqual([])

  const english = await payload.create({ collection, overrideAccess: true, locale: 'en', publishAllLocales: false,
    data: { slug: 'live-english', _status: 'published' } })
  await payload.update({ collection, id: english.id, overrideAccess: true, locale: 'fr', draft: true,
    data: { slug: 'draft-french', _status: 'draft' } })
  const frenchDraft = expect.objectContaining({ id: english.id, path: '/draft-french', published: false })
  expect((await pick('fr', '&q=draft-french')).docs).toEqual([frenchDraft])
  expect((await pick('fr', '&path=/draft-french')).docs).toEqual([frenchDraft])
  findByPath.mockResolvedValueOnce({ id: english.id, published: true })
  expect((await pick('fr', '&path=/draft-french')).docs).toEqual([frenchDraft])
}, 15_000)
