import { commitTransaction, createLocalReq, killTransaction, type CollectionConfig } from 'payload'
import type { SQL } from '@payloadcms/db-postgres/drizzle'
import { PgDialect } from '@payloadcms/db-postgres/drizzle/pg-core'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { createIntegrationHarness } from './harness.js'
import { contentChangesBeforeHook, contentChangesHook } from '../src/hooks/contentChanges.js'
import { pageGuardBeforeChange } from '../src/hooks/pageGuard.js'
import { recordContentChange } from '../src/server/recordContentChange.js'
import { start } from '../src/transitions/start.js'
import type { ResolvedOptions } from '../src/types/contracts.js'

// Written for the merged-main train. Never run against a network DB in a lane.
let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
const isolationMessage = 'Experiments requires PostgreSQL READ COMMITTED so it can see changes committed while waiting for locks. Set the Postgres adapter\'s transactionOptions.isolationLevel to "read committed" or remove the override.'
const linkedFields: CollectionConfig['fields'] = [{ name: 'layout', type: 'blocks', blocks: [{ slug: 'linked', fields: [
  { name: 'experimentArm', type: 'group', fields: [{ name: 'experiment', type: 'text' }, { name: 'arm', type: 'text' }] },
  { name: 'text', type: 'text' }, { name: 'image', type: 'upload', relationTo: 'audit-media' },
  { name: 'link', type: 'relationship', relationTo: 'audit-links' },
] }] }]
beforeAll(async () => {
  harness = await createIntegrationHarness({
    experimental: { localizeStatus: true },
    localization: { locales: ['en', 'fr'], defaultLocale: 'en', fallback: false },
    collections: [{ slug: 'audit-media', upload: { disableLocalStorage: true, filesRequiredOnCreate: false }, access: { read: () => true }, fields: [] },
      // Publicly readable, like a host's media and linked pages, so default-depth reads populate them.
      { slug: 'audit-links', access: { read: () => true }, fields: [{ name: 'title', type: 'text' }] },
      { slug: 'linked-audit-pages', versions: { drafts: true },
        access: { create: () => true, read: () => true, update: () => true, delete: () => true, readVersions: () => true, unlock: () => true },
        hooks: { beforeChange: [contentChangesBeforeHook], afterChange: [contentChangesHook] },
        fields: structuredClone(linkedFields),
      }, { slug: 'linked-audit-asks',
        access: { create: () => true, read: () => true, update: () => true, delete: () => true, readVersions: () => true, unlock: () => true },
        hooks: { beforeChange: [contentChangesBeforeHook], afterChange: [contentChangesHook] },
        fields: structuredClone(linkedFields),
      }, { slug: 'audit-pages', versions: { drafts: { autosave: true }, maxPerDoc: 2 },
      access: { create: () => true, read: () => true, update: () => true, delete: () => true, readVersions: () => true, unlock: () => true },
      fields: [{ name: 'title', type: 'text' }, { name: 'content', type: 'json' }],
    }, { slug: 'localized-audit-pages', versions: { drafts: { localizeStatus: true, autosave: true } },
      access: { create: () => true, read: () => true, update: () => true, delete: () => true, readVersions: () => true, unlock: () => true },
      fields: [{ name: 'title', type: 'text' }, { name: 'content', type: 'json', localized: true }],
    }], puckCollections: ['audit-pages', 'localized-audit-pages'].map(slug => ({ slug, field: 'content' })),
  })
}, 60_000)
afterAll(async () => { await harness?.teardown() })

async function setup(name: string, initialDraft = false, startNow = true, collection = 'audit-pages') {
  const { payload } = harness
  const req = await createLocalReq({}, payload)
  const metric = await payload.create({ collection: 'xp-metrics', req, overrideAccess: true,
    data: { name, slug: name, source: 'binomial', direction: 'increase' } })
  const experiment = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name, slug: name, kind: 'block', unitType: 'visitor', allocation: 100, exposurePolicy: 'render',
    arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50, slot: 'control' },
      { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50, slot: 'variantA' }],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  const content = (value: string) => ({ content: [{ type: 'ExperimentSlot', props: {
    id: 'slot', experiment: { id: String(experiment.id), slug: name },
    control: [{ type: 'Text', props: { text: value } }], variantA: [{ type: 'Text', props: { text: 'Variant' } }],
  } }] })
  const page = await payload.create({ collection, req, overrideAccess: false,
    draft: initialDraft, data: { title: name, content: content('Published'), _status: initialDraft ? 'draft' : 'published' } })
  const begin = () => start(req, { experimentId: experiment.id, options: payload.config.custom!.xp as ResolvedOptions })
  if (startNow) await begin()
  const save = (value: string, draft: boolean, autosave = false) => payload.update({ collection, id: page.id,
    req, overrideAccess: false, draft, autosave, data: { content: content(value), _status: draft ? 'draft' : 'published' } })
  const markers = async () => {
    const phases = await payload.find({ collection: 'xp-phases', req, overrideAccess: true,
      where: { and: [{ experiment: { equals: experiment.id } }, { phase: { equals: 1 } }] } })
    return phases.docs[0]!.contentChanges as unknown[]
  }
  return { payload, req, page, save, markers, experiment, begin, content }
}

test('autosave then publish records exactly one marker against the main published row', async () => {
  const f = await setup('audit-autosave')
  await f.save('Edited', true, true)
  expect(await f.markers()).toHaveLength(0)
  await f.save('Edited', false)
  expect(await f.markers()).toHaveLength(1)
})

test('localized drafts are skipped and single-locale and all-locale publishes each record one marker', async () => {
  const collection = 'localized-audit-pages'
  const f = await setup('audit-localized', false, false, collection)
  const saveFrench = (value: string, draft: boolean) => f.payload.update({
    collection, id: f.page.id, locale: 'fr', overrideAccess: false, draft,
    data: { content: f.content(value), _status: draft ? 'draft' : 'published' },
  })
  await saveFrench('Original French', false)
  await f.begin()
  await saveFrench('Edited French', true)
  expect(await f.markers()).toHaveLength(0)
  await saveFrench('Edited French', false)
  expect(await f.markers()).toHaveLength(1)

  await saveFrench('French draft for all-locale publish', true)
  expect(await f.markers()).toHaveLength(1)
  const published = await f.payload.update({
    collection, id: f.page.id, locale: 'all', overrideAccess: false, publishAllLocales: true, data: { _status: 'published' },
  })
  expect(published).toMatchObject({
    _status: { en: 'published', fr: 'published' },
    content: { en: f.content('Published'), fr: f.content('French draft for all-locale publish') },
  })
  expect(await f.markers()).toHaveLength(2)
}, 15_000)

test('a page save and its content audit share one isolation query', async () => {
  const f = await setup('audit-shared-isolation')
  const id = (await f.payload.db.beginTransaction())!
  f.req.transactionID = id
  const session = f.payload.db.sessions?.[id]!
  const execute = vi.spyOn(session.db as { execute: (statement: SQL) => Promise<unknown> }, 'execute')
  try {
    await f.save('Edited', false)
    const dialect = new PgDialect()
    expect(execute.mock.calls.filter(([statement]) => dialect.sqlToQuery(statement).sql === 'SHOW transaction_isolation')).toHaveLength(1)
    await commitTransaction(f.req)
    expect(await f.markers()).toHaveLength(1)
  } finally {
    execute.mockRestore()
    await killTransaction(f.req)
  }
})

test('the standalone content audit logs unsupported isolation once and the host edit commits without a marker', async () => {
  const f = await setup('audit-borrowed-isolation', false, false)
  const collection = f.payload.collections['linked-audit-asks']!.config
  const layout = (text: string) => [{ blockType: 'linked', experimentArm: { experiment: String(f.experiment.id), arm: 'variantA' }, text }]
  const page = await f.payload.create({ collection: collection.slug, overrideAccess: false, data: { layout: layout('Original') } })
  await f.begin()
  f.req.transactionID = (await f.payload.db.beginTransaction({ isolationLevel: 'repeatable read' }))!
  const transaction = f.req.transactionID
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await expect(recordContentChange({
      collection, req: f.req, previousDoc: page, doc: { ...page, layout: layout('Edited') },
    })).resolves.toBeUndefined()
    expect(f.req.transactionID).toBe(transaction)
    expect(report).toHaveBeenCalledExactlyOnceWith(isolationMessage)
    await expect(f.payload.update({
      collection: collection.slug, req: f.req, id: page.id, overrideAccess: false, data: { layout: layout('Edited') },
    })).resolves.toMatchObject({ layout: [{ text: 'Edited' }] })
    await commitTransaction(f.req)
    expect(await f.payload.findByID({ collection: collection.slug, id: page.id, overrideAccess: false })).toMatchObject({ layout: [{ text: 'Edited' }] })
    expect(await f.markers()).toHaveLength(0)
    expect(report).toHaveBeenCalledExactlyOnceWith(isolationMessage)
  } finally {
    report.mockRestore()
    await killTransaction(f.req)
  }
})

test('the installed Puck content audit lets a publish commit when only the audit encounters unsupported isolation', async () => {
  const f = await setup('audit-puck-isolation')
  const hooks = f.payload.collections['audit-pages']!.config.hooks
  const beforeChange = hooks.beforeChange!
  f.req.transactionID = (await f.payload.db.beginTransaction({ isolationLevel: 'repeatable read' }))!
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    // Isolate the installed audit hook. The placement guard would refuse first.
    hooks.beforeChange = beforeChange.filter(hook => hook !== pageGuardBeforeChange)
    await expect(f.save('Edited', false)).resolves.toMatchObject({ _status: 'published' })
    await commitTransaction(f.req)
    expect(await f.payload.findByID({ collection: 'audit-pages', id: f.page.id, overrideAccess: false, draft: false }))
      .toMatchObject({ _status: 'published', content: f.content('Edited') })
    expect(await f.markers()).toHaveLength(0)
    expect(report).toHaveBeenCalledExactlyOnceWith(isolationMessage)
  } finally {
    hooks.beforeChange = beforeChange
    report.mockRestore()
    await killTransaction(f.req)
  }
})

test('a failed nested audit append rolls back its savepoint and the host edit still commits', async () => {
  const f = await setup('audit-append-failure')
  const table = `"${harness.schemaName}"."xp_phases"`
  await harness.pool.query(`ALTER TABLE ${table} ADD CONSTRAINT audit_append_failure CHECK (jsonb_array_length(content_changes) = 0) NOT VALID`)
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await f.save('Saved despite audit failure', false)
    const saved = await f.payload.findByID({ collection: 'audit-pages', id: f.page.id, overrideAccess: false, draft: false })
    expect(saved.content).toEqual(f.content('Saved despite audit failure'))
    expect(await f.markers()).toHaveLength(0)
    expect(report).toHaveBeenCalledOnce()
  } finally {
    report.mockRestore()
    await harness.pool.query(`ALTER TABLE ${table} DROP CONSTRAINT audit_append_failure`)
  }
  await f.save('Next edit', false)
  expect(await f.markers()).toHaveLength(1)
})
test('maxPerDoc 2, five drafts, then unchanged publish records no marker', async () => {
  const f = await setup('audit-pruning')
  for (let i = 0; i < 5; i++) await f.save(`Draft ${i}`, true)
  const versions = await f.payload.findVersions({ collection: 'audit-pages', req: f.req, overrideAccess: false,
    where: { parent: { equals: f.page.id } }, limit: 0 })
  expect(versions.totalDocs).toBeLessThanOrEqual(2)
  await f.save('Published', false)
  expect(await f.markers()).toHaveLength(0)
})
test('unpublish then republish unchanged records no marker', async () => {
  const f = await setup('audit-republish', false, false)
  await f.payload.create({ collection: 'audit-pages', req: f.req, overrideAccess: false,
    data: { title: 'Another published placement', content: f.content('Published'), _status: 'published' } })
  await f.begin()
  expect(await f.markers()).toHaveLength(0)
  await f.payload.update({ collection: 'audit-pages', id: f.page.id, req: f.req, overrideAccess: false,
    draft: false, data: { _status: 'draft' } })
  expect(await f.markers()).toHaveLength(0)
  await f.save('Published', false)
  expect(await f.markers()).toHaveLength(0)
})

test('unpublish of the only published placement is refused without a content marker', async () => {
  const f = await setup('audit-last-placement')
  await expect(f.payload.update({ collection: 'audit-pages', id: f.page.id, req: f.req, overrideAccess: false,
    draft: false, data: { _status: 'draft' } })).rejects.toMatchObject({ code: 'locked-placement', status: 409,
    message: '“audit-last-placement” is running and this page is the only published place it appears. Stop the test first.' })
  expect(await f.markers()).toHaveLength(0)
  expect((await f.payload.findByID({ collection: 'audit-pages', id: f.page.id, overrideAccess: false, draft: false }))._status).toBe('published')
})

test('first publish of unchanged slots created in a draft records one marker', async () => {
  // Start refuses a slot that is only on a draft (placement-unpublished), so the
  // draft-born page (KI-2) is created after Start, beside the published placement.
  const f = await setup('audit-first-publish')
  const born = await f.payload.create({ collection: 'audit-pages', req: f.req, overrideAccess: false, draft: true,
    data: { title: 'audit-first-publish-born', content: f.content('Published'), _status: 'draft' } })
  expect(await f.markers()).toHaveLength(0)
  await f.payload.update({ collection: 'audit-pages', id: born.id, req: f.req, overrideAccess: false, draft: false,
    data: { content: f.content('Published'), _status: 'published' } })
  expect(await f.markers()).toHaveLength(1)
})


test.each(['image', 'link'] as const)('default-depth unchanged %s publish records nothing; a stored content edit records one', async field => {
  const f = await setup(`audit-expanded-${field}`, false, false)
  const linked = await f.payload.create({ collection: field === 'image' ? 'audit-media' : 'audit-links',
    req: f.req, overrideAccess: true, data: { title: 'Linked document', filename: 'linked.png', mimeType: 'image/png' } })
  const page = await f.payload.create({ collection: 'linked-audit-pages', req: f.req, overrideAccess: false,
    data: { _status: 'published', layout: [{ blockType: 'linked', text: 'Original', [field]: linked.id,
      experimentArm: { experiment: String(f.experiment.id), arm: 'variantA' } }] } })
  await f.begin()
  // An API publish that expands links (Payload's default depth outside the admin): explicit, so the harness config can't hide it.
  const unchanged = await f.payload.update({ collection: 'linked-audit-pages', id: page.id, req: f.req,
    overrideAccess: false, depth: 2, data: { _status: 'published' } })
  expect(unchanged.layout[0][field]).toMatchObject({ id: linked.id })
  expect(await f.markers()).toHaveLength(0)
  await f.payload.update({ collection: 'linked-audit-pages', id: page.id, req: f.req, overrideAccess: false, depth: 2,
    data: { _status: 'published', layout: [{ ...unchanged.layout[0], text: 'Changed', [field]: linked.id }] } })
  expect(await f.markers()).toHaveLength(1)
  await f.payload.update({ collection: 'linked-audit-pages', id: page.id, req: f.req, overrideAccess: false,
    depth: 0, data: { _status: 'published' } })
  expect(await f.markers()).toHaveLength(1)
})

test('collection without drafts: depth-2 unchanged upload and relationship write records nothing; a content edit records one', async () => {
  const f = await setup('audit-expanded-no-drafts', false, false)
  const image = await f.payload.create({ collection: 'audit-media', req: f.req, overrideAccess: true,
    data: { filename: 'no-drafts.png', mimeType: 'image/png' } })
  const link = await f.payload.create({ collection: 'audit-links', req: f.req, overrideAccess: true,
    data: { title: 'Linked document' } })
  const page = await f.payload.create({ collection: 'linked-audit-asks', req: f.req, overrideAccess: false,
    data: { layout: [{ blockType: 'linked', text: 'Original', image: image.id, link: link.id,
      experimentArm: { experiment: String(f.experiment.id), arm: 'variantA' } }] } })
  await f.begin()
  const unchanged = await f.payload.update({ collection: 'linked-audit-asks', id: page.id, req: f.req,
    overrideAccess: false, depth: 2, data: {} })
  expect(unchanged.layout[0].image).toMatchObject({ id: image.id })
  expect(unchanged.layout[0].link).toMatchObject({ id: link.id })
  expect(await f.markers()).toHaveLength(0)
  await f.payload.update({ collection: 'linked-audit-asks', id: page.id, req: f.req, overrideAccess: false, depth: 2,
    data: { layout: [{ ...unchanged.layout[0], text: 'Changed', image: image.id, link: link.id }] } })
  expect(await f.markers()).toHaveLength(1)
})
