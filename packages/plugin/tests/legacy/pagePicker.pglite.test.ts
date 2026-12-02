import { PGlite } from '@electric-sql/pglite'
import { postgresAdapter, type PostgresAdapter } from '@payloadcms/db-postgres'
import { pushSchema } from 'drizzle-kit/api'
import { drizzle } from 'drizzle-orm/pglite'
import { BasePayload, buildConfig } from 'payload'
import { expect, test } from 'vitest'
import { buildEndpoints } from '../../src/endpoints/index.js'
import { sampleOptions } from '../collections/fixtures.js'
import { fakeReq } from '../_fakes/req.js'

test('the manager REST route queries Payload draft and live rows through the Postgres adapter', { timeout: 30_000 }, async () => {
  const client = new PGlite()
  try {
    const payload = await new BasePayload().init({
      config: buildConfig({
        secret: 'test-only',
        db: postgresAdapter({ pool: {}, transactionOptions: false, push: false }),
        collections: [{ slug: 'pages', admin: { useAsTitle: 'title' }, versions: { drafts: true },
          access: { read: ({ req }) => req.user?.id === 2 ? { _status: { equals: 'published' } } : Boolean(req.user) },
          fields: [{ name: 'title', type: 'text', required: true }, { name: 'slug', type: 'text', required: true }],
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

    const original = await payload.create({ collection: 'pages', data: { title: 'Thank You', slug: 'published', _status: 'published' } })
    const draftOnly = await payload.create({ collection: 'pages', draft: true, data: { title: 'Thank You', slug: 'draft-only' } })
    await payload.update({ collection: 'pages', id: original.id, draft: true, data: { slug: 'renamed', _status: 'draft' } })

    const options = { ...sampleOptions(), puck: { enabled: true, collections: ['pages'] },
      pages: { collections: [{ slug: 'pages', pathOf: (doc: Record<string, unknown>) => `/${doc.slug}`, findByPath: async () => null }] } }
    const endpoint = buildEndpoints({ options }).find(route => route.path === '/xp/pages')!
    const browse = async (query: string, user: number) => {
      const req = fakeReq({ payload, user: { id: user }, url: `https://example.test/api/xp/pages?collection=pages&${query}` })
      const response = await endpoint.handler(req)
      expect(response.status).toBe(200)
      return response.json()
    }
    expect(await browse('mode=block&q=Thank+You', 1)).toMatchObject({ totalDocs: 2, docs: [
      { id: original.id, address: '/renamed', status: 'changed', updatedAt: expect.any(String) },
      { id: draftOnly.id, address: '/draft-only', status: 'draft' },
    ] })
    expect(await browse('q=%2Frenamed', 1)).toMatchObject({
      totalDocs: 1, docs: [{ id: original.id, path: '/published', draftAddress: '/renamed', status: 'changed' }],
    })
    expect(await browse('q=Thank+You', 2)).toMatchObject({
      totalDocs: 1, docs: [{ id: original.id, path: '/published', status: 'published' }],
    })
  } finally {
    await client.close()
  }
})
