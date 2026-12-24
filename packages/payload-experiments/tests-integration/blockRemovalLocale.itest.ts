import { createLocalReq, type CollectionConfig } from 'payload'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createIntegrationHarness } from './harness.js'
import { scanBlockPlacements } from '../src/transitions/placements.js'
import { createExperimentBlock } from '../src/blocks/createExperimentBlock.js'
import { handlePlacementStatus } from '../src/endpoints/placementStatus.js'
import { fakeReq } from '../tests/_fakes/req.js'
import { stop } from '../src/transitions/stop.js'
import { decide } from '../src/transitions/decide.js'
import { start } from '../src/transitions/start.js'
import type { ResolvedOptions } from '../src/types/contracts.js'

// Train only; estimate <3 s of test work plus bootstrap, per id mode.
describe.each([false, true])('localized content with localizeStatus=%s', localizeStatus => {
let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let sequence = 0
beforeAll(async () => {
  harness = await createIntegrationHarness({
    experimental: { localizeStatus },
    localization: { locales: ['en', 'fr'], defaultLocale: 'en', fallback: true },
    pages: { collections: [{ slug: 'locale-pages', pathOf: doc => {
      if (doc.slug == null) return null
      expect(typeof doc.slug).toBe('string')
      return `/${doc.slug}`
    }, findByPath: async (path, req) => {
      const result = await req.payload.find({ collection: 'locale-pages', req: { ...req }, overrideAccess: false, locale: 'fr', fallbackLocale: false,
        depth: 0, limit: 1, draft: false, where: { slug: { equals: path.slice(1) } } })
      const page = result.docs[0]
      return page ? { id: page.id, published: page._status === 'published' } : null
    } }] },
    puckCollections: ['locale-puck', 'locale-bulk-puck'], blocks: { collections: ['locale-blocks', 'locale-bulk-blocks'].map(slug => ({ slug, field: 'layout', appliesTo: doc => { expect(typeof doc.title).toBe('string'); return true } })) },
    collections: ([
      { slug: 'locale-pages', trash: true, versions: { drafts: true }, fields: [{ name: 'slug', type: 'text', localized: true }] },
      { slug: 'locale-puck', trash: true, versions: { drafts: true }, fields: [{ name: 'puckData', type: 'json', localized: true }] },
      { slug: 'locale-bulk-puck', versions: { drafts: true }, fields: [{ name: 'puckData', type: 'json', localized: true }] },
      { slug: 'locale-bulk-blocks', versions: { drafts: true }, fields: [{ name: 'title', type: 'text', localized: true }, { name: 'layout', type: 'blocks', localized: true,
        blocks: [{ slug: 'text', fields: [{ name: 'text', type: 'text' }] },
          createExperimentBlock({ blocks: [{ slug: 'text', fields: [{ name: 'text', type: 'text' }] }] })] }] },
      { slug: 'locale-blocks', trash: true, versions: { drafts: true }, fields: [{ name: 'title', type: 'text', localized: true }, { name: 'layout', type: 'blocks', localized: true,
        blocks: [{ slug: 'text', fields: [{ name: 'text', type: 'text' }] },
          createExperimentBlock({ blocks: [{ slug: 'text', fields: [{ name: 'text', type: 'text' }] }] })] }] },
    ] satisfies CollectionConfig[]).map(collection => ({ ...collection, versions: { drafts: { localizeStatus } },
      access: { create: () => true, read: () => true, update: () => true, delete: () => true, readVersions: () => true, unlock: () => true } })),
  })
}, 60_000)
afterAll(async () => { await harness?.teardown() }, 60_000)
const request = (locale: string) => createLocalReq({ locale, fallbackLocale: 'null' }, harness.payload)
const options = () => harness.payload.config.custom!.xp as ResolvedOptions

test.runIf(localizeStatus)('placement status uses the localized draft path until that language has published', async () => {
  const { payload } = harness
  const collection = 'locale-pages'
  const write = async (locale: string, slug: string, draft: boolean, id?: number | string) => {
    const args = { collection, locale, req: await request(locale), overrideAccess: false, draft,
      data: { slug, _status: draft ? 'draft' : 'published' } }
    return id == null ? payload.create(args) : payload.update({ ...args, id })
  }
  const { id } = await write('en', 'first-english', true)
  await write('fr', 'published-french', false, id)
  await write('en', 'renamed-english', true, id)
  const status = async (locale: string) => {
    const req = fakeReq({ payload, body: JSON.stringify({ docs: [{ collection, id }] }) })
    req.locale = locale
    req.fallbackLocale = false
    const response = await handlePlacementStatus(req, { options: options() })
    expect(response.status).toBe(200)
    return (await response.json()).docs[`${collection}:${id}`]
  }
  expect(await status('all')).toEqual({ path: '/renamed-english',
    pathsByLocale: { en: '/renamed-english', fr: '/published-french' }, tests: [] })
  await payload.update({ collection, id, locale: 'fr', req: await request('fr'), overrideAccess: false, data: { _status: 'draft' } })
  await write('fr', 'renamed-french', true, id)
  expect(await status('fr')).toEqual({ path: '/published-french', tests: [] })
}, 15_000)

test.each(['puck', 'blocks'] as const)('localized %s Start, Decide and guards share placements across every language', async editor => {
  const suffix = ++sequence, { payload } = harness, collection = `locale-${editor}`
  const req = await request('fr')
  const metric = await payload.create({ collection: 'xp-metrics', req, overrideAccess: true,
    data: { name: 'Goal', slug: `locale-goal-${suffix}`, source: 'binomial', direction: 'increase' } })
  const experiment = await payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: 'Localized placement', slug: `locale-test-${suffix}`, kind: 'block', unitType: 'visitor', allocation: 100, exposurePolicy: 'render',
    arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50, slot: 'control' },
      { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50, slot: 'variantA' }],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  const content = editor === 'puck' ? { puckData: { content: [{ type: 'ExperimentSlot', props: { experiment: { id: experiment.id, slug: experiment.slug },
    control: [{ type: 'Text', props: { text: 'Original' } }], variantA: [{ type: 'Text', props: { text: 'Variant' } }] } }] } }
    : { layout: [{ blockType: 'xpExperiment', experiment: experiment.slug, slots: [
      { slot: 'control', blocks: [{ blockType: 'text', text: 'Original' }] },
      { slot: 'variantA', blocks: [{ blockType: 'text', text: 'Variant' }] },
    ] }] }
  const empty = editor === 'puck' ? { puckData: { content: [] } } : { layout: [] }
  const page = await payload.create({ collection, req: await request('en'), locale: 'en', overrideAccess: false, data: { title: 'Localized page', ...empty, _status: 'published' } })
  await payload.update({ collection, id: page.id, req, locale: 'fr', overrideAccess: false, data: { title: 'Localized page', ...content, _status: 'published' } })
  await payload.update({ collection, id: page.id, req: await request('en'), locale: 'en', overrideAccess: false, data: { title: 'Localized page', ...empty, _status: 'published' } })
  const scan = (locale: string) => request(locale).then(req => scanBlockPlacements(req, { slug: String(experiment.slug), publishedOnly: true,
    puckCollections: options().puck!.collections, blocksCollections: options().blocks!.collections }))
  for (const locale of ['en', 'fr']) expect(await scan(locale)).toEqual([expect.objectContaining({ id: page.id, published: true, localized: true, locale: 'fr' })])
  await start(await request('en'), { experimentId: experiment.id, options: options() })
  const started = await payload.find({ collection: 'xp-phases', req: await request('en'), overrideAccess: true, depth: 0, where: { experiment: { equals: experiment.id } } })
  expect(started.docs[0]!.placementDocs).toEqual([{ collection, id: page.id }])
  for (const operation of ['delete', 'unpublish', 'trash']) {
    const locale = localizeStatus && operation === 'unpublish' ? 'fr' : 'en'
    const work = operation === 'delete' ? payload.delete({ collection, id: page.id, req: await request('en'), overrideAccess: false })
      : payload.update({ collection, id: page.id, req: await request(locale), overrideAccess: false, data: operation === 'unpublish' ? { _status: 'draft' } : { deletedAt: new Date().toISOString() } })
    await expect(work).rejects.toMatchObject({ code: 'locked-placement', message: '“Localized placement” is running and this page is the only published place it appears. Stop the test first.' })
  }
  await expect(payload.update({ collection, id: page.id, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { title: 'Localized page', ...empty, _status: 'published' } })).rejects.toMatchObject({ code: 'locked-placement', message: expect.stringContaining('only published place') })
  // Publishing a new French-only placement while running appends it to the round.
  const french = await payload.create({ collection, req: await request('en'), locale: 'en', overrideAccess: false,
    data: { title: 'New French-only placement', ...empty, _status: 'draft' } })
  await payload.update({ collection, id: french.id, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { title: 'New French-only placement', ...content, _status: 'published' } })
  const recorded = await payload.find({ collection: 'xp-phases', req: await request('en'), overrideAccess: true, depth: 0, where: { experiment: { equals: experiment.id } } })
  expect(recorded.docs[0]!.placementDocs).toEqual(expect.arrayContaining([{ collection, id: french.id }]))
  await payload.delete({ collection, id: french.id, req: await request('en'), overrideAccess: false })
  // X is French-only; Y is English-only. Removing X is allowed even though
  // the remaining stored copy is in a different language.
  const other = await payload.create({ collection, req: await request('en'), locale: 'en', overrideAccess: false,
    data: { title: 'Localized page', ...content, _status: 'published' } })
  const phase = await payload.find({ collection: 'xp-phases', req: await request('fr'), overrideAccess: true, depth: 0, where: { experiment: { equals: experiment.id } } })
  expect(phase.docs[0]!.placementDocs).toEqual(expect.arrayContaining([{ collection, id: other.id }]))
  await payload.update({ collection, id: other.id, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { title: 'Localized page', ...empty, _status: 'published' } })
  await payload.delete({ collection, id: page.id, req: await request('en'), overrideAccess: false })
  expect((await scan('fr')).every(placement => placement.id !== page.id)).toBe(true)
  // Empty localized native-block arrays are stored as absent, so French
  // falls back to English. Both scan rows refer to this same page.
  const englishViews = () => editor === 'blocks'
    ? ['en', 'fr'].map(locale => expect.objectContaining({ id: other.id, published: true, locale, allLocales: true }))
    : [expect.objectContaining({ id: other.id, published: true, locale: 'en' })]
  expect(await scan('en')).toEqual(englishViews())
  // Publishing French must preserve the published English block, even when
  // the latest English draft has removed it (Payload's published-version base).
  await payload.update({ collection, id: other.id, req: await request('en'), locale: 'en', draft: true, overrideAccess: false,
    data: { ...empty, _status: 'draft' } })
  await payload.update({ collection, id: other.id, req: await request('fr'), publishSpecificLocale: 'fr', overrideAccess: false,
    data: { ...empty, _status: 'published' } })
  expect(await scan('en')).toEqual(englishViews())
  // Bulk publishing uses the main rows rather than that latest draft too.
  const bulk = await payload.update({ collection, where: { id: { equals: other.id } }, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { _status: 'published' } })
  expect(bulk.errors).toEqual([])
  expect(bulk.docs.map(doc => doc.id)).toEqual([other.id])
  expect(await scan('en')).toEqual(englishViews())
  // Restore English content in the draft before the bilingual-removal scenario.
  await payload.update({ collection, id: other.id, req: await request('en'), locale: 'en', draft: true, overrideAccess: false,
    data: { ...content, _status: 'draft' } })
  await payload.update({ collection, id: other.id, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { title: 'Localized page', ...content, _status: 'published' } })
  // Removing only French from a bilingual page keeps the English copy.
  await payload.update({ collection, id: other.id, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { title: 'Localized page', ...empty, _status: 'published' } })
  expect(await scan('en')).toEqual(englishViews())
  await expect(payload.update({ collection, id: other.id, req: await request('en'), locale: 'en', overrideAccess: false,
    data: { title: 'Localized page', ...empty, _status: 'published' } })).rejects.toMatchObject({ code: 'locked-placement',
    message: '“Localized placement” is running and this is the only published place it appears. Stop the test, or keep its block on this page.' })

  // Leave only French before deciding, so the default-language rescan cannot
  // accidentally pass by finding the sibling's former English placement.
  await payload.update({ collection, id: other.id, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { title: 'Localized page', ...content, _status: 'published' } })
  await payload.update({ collection, id: other.id, req: await request('en'), locale: 'en', overrideAccess: false,
    data: { title: 'Localized page', ...empty, _status: 'published' } })
  expect(await scan('en')).toEqual([expect.objectContaining({ id: other.id, published: true, locale: 'fr' })])
  await stop(await request('en'), { experimentId: experiment.id })
  if (localizeStatus) await payload.create({ collection, req: await request('en'), locale: 'en', draft: true, overrideAccess: false,
    data: { title: 'Unpublished English copy', ...content, _status: 'draft' } })
  await expect(decide(await request('en'), { experimentId: experiment.id, winnerArm: 'variantA',
    note: 'Choose the variant', confirmation: 'Variant A' })).resolves.toMatchObject({ doc: { status: 'decided' } })
  if (localizeStatus) {
    const decided = await payload.find({ collection: 'xp-phases', req: await request('en'), overrideAccess: true, depth: 0,
      where: { experiment: { equals: experiment.id } } })
    expect(decided.docs[0]!.placementDocs).toEqual([{ collection, id: other.id }])
  }
}, 30_000) // Includes save-path regressions; run for both id types in the lane.

test.each(['puck', 'blocks'] as const)('localized %s PublishMany checks the latest draft with only a status payload', async editor => {
  const { payload } = harness, suffix = ++sequence, collection = `locale-bulk-${editor}`
  const metric = await payload.create({ collection: 'xp-metrics', req: await request('en'), overrideAccess: true,
    data: { name: 'Bulk goal', slug: `bulk-goal-${suffix}`, source: 'binomial', direction: 'increase' } })
  const experiment = await payload.create({ collection: 'xp-experiments', req: await request('en'), overrideAccess: true, data: {
    name: 'Bulk localized placement', slug: `bulk-test-${suffix}`, kind: 'block', unitType: 'visitor', allocation: 100, exposurePolicy: 'render',
    arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50, slot: 'control' },
      { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50, slot: 'variantA' }],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  const content = editor === 'puck' ? { puckData: { content: [{ type: 'ExperimentSlot', props: { experiment: { id: experiment.id, slug: experiment.slug },
    control: [{ type: 'Text', props: { text: 'Original' } }], variantA: [{ type: 'Text', props: { text: 'Variant' } }] } }] } }
    : { layout: [{ blockType: 'xpExperiment', experiment: experiment.slug, slots: [
      { slot: 'control', blocks: [{ blockType: 'text', text: 'Original' }] },
      { slot: 'variantA', blocks: [{ blockType: 'text', text: 'Variant' }] },
    ] }] }
  const empty = editor === 'puck' ? { puckData: { content: [] } } : { layout: [] }
  const page = await payload.create({ collection, req: await request('en'), locale: 'en', overrideAccess: false,
    data: { title: 'Bulk page', ...content, _status: 'published' } })
  // Match the former inline case: French is explicitly empty. Puck stores the
  // empty JSON; native block arrays remain absent and fall back to English.
  await payload.update({ collection, id: page.id, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { title: 'Bulk page', ...empty, _status: 'published' } })
  await start(await request('en'), { experimentId: experiment.id, options: options() })
  await payload.update({ collection, id: page.id, req: await request('en'), locale: 'en', draft: true, overrideAccess: false,
    data: { ...empty, _status: 'draft' } })
  // PublishMany sends no content fields. With a localized status, publishing
  // French preserves the English main row. A shared status publishes both.
  const result = await payload.update({ collection, where: { id: { equals: page.id } }, req: await request('fr'), locale: 'fr', draft: true, overrideAccess: false,
    data: { _status: 'published' } })
  if (localizeStatus) {
    expect(result.errors).toEqual([])
    expect(result.docs.map(doc => doc.id)).toEqual([page.id])
  } else {
    expect(result.docs).toEqual([])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toMatchObject({ id: page.id, message: expect.stringContaining('only published place') })
  }
  const published = await scanBlockPlacements(await request('en'), { slug: String(experiment.slug), publishedOnly: true,
    puckCollections: options().puck!.collections, blocksCollections: options().blocks!.collections })
  expect(published).toEqual(editor === 'blocks'
    ? ['en', 'fr'].map(locale => expect.objectContaining({ id: page.id, published: true, locale, allLocales: true }))
    : [expect.objectContaining({ id: page.id, published: true, locale: 'en' })])
  await stop(await request('en'), { experimentId: experiment.id })
}, 30_000)


test('a page test protects a localized French slug during rename and unpublish', async () => {
  const { payload } = harness, suffix = ++sequence
  const pages = []
  for (const role of ['original', 'variant']) {
    const page = await payload.create({ collection: 'locale-pages', req: await request('en'), locale: 'en', overrideAccess: false,
      data: { slug: `english-${role}-${suffix}`, _status: 'published' } })
    await payload.update({ collection: 'locale-pages', id: page.id, req: await request('fr'), locale: 'fr', overrideAccess: false,
      data: { slug: `french-${role}-${suffix}`, _status: 'published' } })
    pages.push(page)
  }
  const metric = await payload.create({ collection: 'xp-metrics', req: await request('en'), overrideAccess: true,
    data: { name: 'Page goal', slug: `locale-page-goal-${suffix}`, source: 'binomial', direction: 'increase' } })
  const experiment = await payload.create({ collection: 'xp-experiments', req: await request('en'), overrideAccess: true, data: {
    name: 'Localized addresses', slug: `locale-page-test-${suffix}`, kind: 'page', pageCollection: 'locale-pages', unitType: 'visitor', allocation: 100, exposurePolicy: 'pageview',
    arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50, pageTarget: `/french-original-${suffix}` },
      { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50, pageTarget: `/french-variant-${suffix}` }],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  await start(await request('en'), { experimentId: experiment.id, options: options() })
  for (const page of pages) for (const data of [{ slug: `renamed-${page.id}`, _status: 'published' }, { _status: 'draft' }]) {
    await expect(payload.update({ collection: 'locale-pages', id: page.id, req: await request('fr'), locale: 'fr', overrideAccess: false, data }))
      .rejects.toMatchObject({ code: 'locked-placement' })
  }
  if (localizeStatus) {
    const page = pages[0]!
    await expect(payload.update({ collection: 'locale-pages', id: page.id, req: await request('en'), locale: 'en', overrideAccess: false,
      data: { _status: 'draft' } })).resolves.toMatchObject({ _status: 'draft' })
    await expect(payload.update({ collection: 'locale-pages', id: page.id, req: await request('en'), locale: 'en', overrideAccess: false,
      unpublishAllLocales: true, data: {} })).rejects.toMatchObject({ code: 'locked-placement' })
    await expect(payload.delete({ collection: 'locale-pages', id: page.id, req: await request('en'), overrideAccess: false })).rejects.toMatchObject({ code: 'locked-placement' })
  }
  await stop(await request('en'), { experimentId: experiment.id })
}, 30_000) // Train-only; estimated under 1 s, unmeasured until the coordinator runs it.

test.runIf(localizeStatus)('bulk French unpublish excludes selected French placements and keeps published English siblings', async () => {
  const { payload } = harness, collection = 'locale-bulk-puck', suffix = ++sequence
  const metric = await payload.create({ collection: 'xp-metrics', req: await request('en'), overrideAccess: true,
    data: { name: 'Goal', slug: `status-goal-${suffix}`, source: 'binomial', direction: 'increase' } })
  const experiment = await payload.create({ collection: 'xp-experiments', req: await request('en'), overrideAccess: true, data: {
    name: 'Localized bulk placement', slug: `status-test-${suffix}`, kind: 'block', unitType: 'visitor', allocation: 100, exposurePolicy: 'render',
    arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50, slot: 'control' },
      { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50, slot: 'variantA' }],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  const puckData = { content: [{ type: 'ExperimentSlot', props: { experiment: { slug: experiment.slug },
    control: [{ type: 'Text', props: { text: 'Original' } }], variantA: [{ type: 'Text', props: { text: 'Variant' } }],
  } }] }
  const createFrench = async () => payload.create({ collection, req: await request('fr'), locale: 'fr', overrideAccess: false,
    data: { puckData, _status: 'published' } })
  const first = await createFrench(), second = await createFrench()
  const unpublishBoth = async () => payload.update({ collection, req: await request('fr'), locale: 'fr', overrideAccess: false,
    where: { id: { in: [first.id, second.id] } }, data: { _status: 'draft' } })
  await start(await request('en'), { experimentId: experiment.id, options: options() })
  const refused = await unpublishBoth()
  expect(refused.docs).toEqual([])
  expect(refused.errors).toHaveLength(2)
  await payload.update({ collection, id: first.id, req: await request('en'), locale: 'en', overrideAccess: false, data: { puckData, _status: 'published' } })
  const allowed = await unpublishBoth()
  expect(allowed.errors).toEqual([])
  expect(allowed.docs).toHaveLength(2)
}, 30_000)
})
