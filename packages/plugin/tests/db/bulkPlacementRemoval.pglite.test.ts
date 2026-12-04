import { PGlite } from '@electric-sql/pglite'
import { postgresAdapter, type PostgresAdapter } from '@payloadcms/db-postgres'
import { pushSchema } from 'drizzle-kit/api'
import { drizzle } from 'drizzle-orm/pglite'
import { BasePayload, buildConfig } from 'payload'
import { expect, test } from 'vitest'
import { bulkPlacementStatuses } from '../../src/db/bulkPlacementRemoval.js'
import { fakeReq } from '../_fakes/req.js'

test.each(['serial', 'uuid'] as const)('bulk removal reads main-table locale statuses with %s ids', async idType => {
  const client = new PGlite()
  try {
    const payload = new BasePayload()
    payload.config = await buildConfig({
      secret: 'pglite-test',
      collections: [{ slug: 'local-pages', dbName: 'custom_pages', versions: { drafts: { localizeStatus: true } },
        fields: [{ name: 'title', type: 'text', localized: true }] }],
      db: postgresAdapter({ idType, pool: {}, schemaName: 'host', localesSuffix: '_languages' }),
      experimental: { localizeStatus: true },
      localization: { locales: ['en', 'fr'], defaultLocale: 'en' },
    })
    payload.collections = Object.fromEntries(payload.config.collections.map(config => [config.slug, { config }]))
    const adapter = payload.config.db.init({ payload }) as typeof payload.db & PostgresAdapter
    payload.db = adapter
    await adapter.init!()
    const db = drizzle(client)
    const push = await pushSchema(adapter.schema, db)
    await push.apply()
    Object.assign(adapter, { drizzle: db })

    const first = (await client.query<{ id: number | string }>('INSERT INTO host.custom_pages DEFAULT VALUES RETURNING id')).rows[0]!.id
    const second = (await client.query<{ id: number | string }>('INSERT INTO host.custom_pages DEFAULT VALUES RETURNING id')).rows[0]!.id
    await client.query(`INSERT INTO host.custom_pages_languages (_parent_id, _locale, _status)
      VALUES ($1, 'en', 'draft'), ($1, 'fr', 'published'), ($2, 'en', 'published')`, [first, second])
    const req = fakeReq({ payload })
    expect(await bulkPlacementStatuses(req, 'local-pages', [first, second])).toEqual(new Map([
      [String(first), { en: 'draft', fr: 'published' }],
      [String(second), { en: 'published' }],
    ]))
    expect(await bulkPlacementStatuses(req, 'local-pages', [second])).toEqual(new Map([[String(second), { en: 'published' }]]))
  } finally { await client.close() }
}, 60_000)
