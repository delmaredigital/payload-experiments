import { PGlite } from '@electric-sql/pglite'
import { postgresAdapter, type PostgresAdapter } from '@payloadcms/db-postgres'
import { pushSchema } from 'drizzle-kit/api'
import { drizzle } from 'drizzle-orm/pglite'
import { BasePayload, buildConfig } from 'payload'
import { expect, test, vi } from 'vitest'
import { createExperimentBlock } from '../../src/blocks/createExperimentBlock.js'
import { storedPlacementStatuses } from '../../src/db/placements.js'
import { hasOtherPublishedBlockPlacement, publishedBlockPlacementPages, scanBlockPlacements } from '../../src/transitions/placements.js'
import { scanPlacements } from '../../src/transitions/placementInteractions.js'
import { fakeReq } from '../_fakes/req.js'
import { sampleOptions } from '../collections/fixtures.js'

test.each(['serial', 'uuid'] as const)('published scans and bulk removal use main-table locale statuses with %s ids', async idType => {
  const client = new PGlite()
  try {
    const collection = 'local-pages'
    const puckCollections = [collection]
    const blocksCollections = [{ slug: collection, field: 'layout', appliesTo: (doc: Record<string, unknown>) => doc.editor === 'blocks' }]
    const options = { ...sampleOptions(), puck: { enabled: true, collections: puckCollections }, blocks: { collections: blocksCollections } }
    const text = { slug: 'text', fields: [{ name: 'text', type: 'text' as const }] }
    const payload = await new BasePayload().init({ config: buildConfig({
      secret: 'pglite-test',
      collections: [{ slug: collection, dbName: 'custom_pages', versions: { drafts: true },
        access: { read: () => true },
        fields: [
          { name: 'editor', type: 'text' },
          { name: 'puckData', type: 'json', localized: true },
          { name: 'layout', type: 'blocks', localized: true, blocks: [text, createExperimentBlock({ blocks: [text] })] },
        ],
      }],
      db: postgresAdapter({ idType, pool: {}, schemaName: 'host', localesSuffix: '_languages', transactionOptions: false, push: false }),
      localization: { locales: ['en', 'fr'], defaultLocale: 'en' },
      typescript: { autoGenerate: false },
    }), disableDBConnect: true, disableOnInit: true })
    expect(payload.collections[collection]?.config.versions).toMatchObject({ drafts: { localizeStatus: true } })
    const adapter = payload.db as unknown as PostgresAdapter
    const db = drizzle(client, { schema: adapter.schema })
    const push = await pushSchema(adapter.schema, drizzle(client))
    await push.apply()
    Object.assign(adapter, { drizzle: db })
    adapter.resolveInitializing()

    const publishOne = await payload.create({ collection, locale: 'en', overrideAccess: true, data: { editor: 'puck', _status: 'published' } })
    const publishAll = await payload.create({ collection, locale: 'en', overrideAccess: true, publishAllLocales: true, data: { editor: 'puck' } })
    expect(await storedPlacementStatuses(fakeReq({ payload }), collection, [publishOne.id, publishAll.id])).toEqual(new Map([
      [String(publishOne.id), { en: 'published' }],
      [String(publishAll.id), { en: 'published', fr: 'published' }],
    ]))

    for (const editor of ['puck', 'blocks'] as const) {
      const slug = `placement-${editor}`
      const content = editor === 'puck'
        ? { puckData: { content: [{ type: 'ExperimentSlot', props: { experiment: { slug }, control: [{}], variantA: [{}] } }] } }
        : { layout: [{ blockType: 'xpExperiment', experiment: slug, slots: [
          { slot: 'control', blocks: [{ blockType: 'text', text: 'Original' }] },
          { slot: 'variantA', blocks: [{ blockType: 'text', text: 'Variant' }] },
        ] }] }
      const empty = editor === 'puck' ? { puckData: { content: [] } } : { layout: [] }
      const mixed = await payload.create({ collection, locale: 'en', overrideAccess: true, draft: true, data: { editor, ...content, _status: 'draft' } })
      await payload.update({ collection, id: mixed.id, locale: 'fr', overrideAccess: true, data: { ...content, _status: 'published' } })
      const live = await payload.create({ collection, locale: 'en', overrideAccess: true, publishAllLocales: false, data: { editor, ...content, _status: 'published' } })
      await payload.update({ collection, id: live.id, locale: 'en', overrideAccess: true, draft: true, data: { ...empty, _status: 'draft' } })

      const req = fakeReq({ payload })
      req.locale = 'en'
      expect(await storedPlacementStatuses(req, collection, [mixed.id, live.id])).toEqual(new Map([
        [String(mixed.id), { en: 'draft', fr: 'published' }],
        [String(live.id), { en: 'published' }],
      ]))
      const scan = { slug, puckCollections, blocksCollections }
      const published = [
        expect.objectContaining({ id: mixed.id, editor, locale: 'fr', published: true }),
        expect.objectContaining({ id: live.id, editor, locale: 'en', published: true }),
      ]
      expect(await scanBlockPlacements(req, scan)).toEqual(expect.arrayContaining([
        ...published, expect.objectContaining({ id: mixed.id, editor, locale: 'en', published: false }),
      ]))
      const placements = await scanBlockPlacements(req, { ...scan, publishedOnly: true })
      expect(placements).toHaveLength(2)
      expect(placements).toEqual(expect.arrayContaining(published))
      expect(await scanPlacements(req, options, slug, { publishedOnly: 'localized' })).toEqual(placements)
      const impact = []
      for await (const page of publishedBlockPlacementPages(req, options, slug)) impact.push(...page.placements)
      expect(impact).toHaveLength(2)
      expect(impact).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: mixed.id, locale: 'fr' }),
        expect.objectContaining({ id: live.id, locale: 'en' }),
      ]))
      const excludePublished = (_collection: string, id: number | string, view: { locale: string }) => id === live.id || view.locale === 'fr'
      await expect(hasOtherPublishedBlockPlacement(req, options, slug, excludePublished)).resolves.toBe(false)
      const bulk = { documents: new Set<string>(), refusals: new Map<string, string>(), change: { collection, draft: false, deleting: true } }
      await expect(hasOtherPublishedBlockPlacement(req, options, slug, excludePublished, bulk)).resolves.toBe(false)

      // A publish that removes the English draft slot between the two reads
      // must not make that earlier slot count as a published sibling.
      const read = payload.find.bind(payload)
      const find = vi.spyOn(payload, 'find').mockImplementationOnce(async args => {
        const result = await read(args)
        await payload.update({ collection, id: mixed.id, locale: 'en', overrideAccess: true, data: { ...empty, _status: 'published' } })
        return result
      })
      try {
        await expect(hasOtherPublishedBlockPlacement(req, options, slug, excludePublished, bulk)).resolves.toBe(false)
        expect(await storedPlacementStatuses(req, collection, [mixed.id])).toEqual(new Map([
          [String(mixed.id), { en: 'published', fr: 'published' }],
        ]))
      } finally { find.mockRestore() }
    }

    const slot = (slug: string, control: unknown[] = [{}]) => ({
      type: 'ExperimentSlot', props: { id: `${slug}-slot`, experiment: { slug }, control, variantA: [{}] },
    })
    const inner = slot('inner'), outer = slot('outer')
    const flat = { content: [outer, inner] }
    const nested = { content: [slot('outer', [inner])] }
    const page = await payload.create({ collection, locale: 'en', overrideAccess: true, data: { editor: 'puck', puckData: flat, _status: 'published' } })
    const req = fakeReq({ payload }); req.locale = 'en'
    const scan = (slug: string) => scanBlockPlacements(req, { slug, puckCollections, blocksCollections, publishedOnly: true })

    // A direct content seed without localized statuses leaves the nested language unpublished.
    const puckData = { en: flat, fr: nested }
    await payload.db.updateOne({ collection, id: page.id, req, data: { puckData } })
    expect((await storedPlacementStatuses(req, collection, [page.id])).get(String(page.id))?.fr).not.toBe('published')
    expect((await scan('inner')).map(placement => placement.locale)).not.toContain('fr')

    await payload.db.updateOne({ collection, id: page.id, req, data: { puckData, _status: { en: 'published', fr: 'published' } } })
    for (const slug of ['outer', 'inner']) {
      expect(await scan(slug)).toMatchObject([
        { id: page.id, locale: 'en', nestedTests: [] },
        { id: page.id, locale: 'fr', nestedTests: [{ outerSlug: 'outer', innerSlug: 'inner' }] },
      ])
    }
  } finally { await client.close() }
}, 60_000)
