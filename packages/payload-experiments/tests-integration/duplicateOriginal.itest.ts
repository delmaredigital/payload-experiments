import { Forbidden, killTransaction, type Block, type CollectionConfig, type PayloadRequest } from 'payload'
import { createLocalReq } from '../src/payloadCompat.js'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { XP_IF_UPDATED_AT_HEADER } from '../src/constants.js'
import { createExperimentBlock } from '../src/blocks/createExperimentBlock.js'
import { PAGE_COPY } from '../src/testSurface/copy/pages.js'
import type { ExperimentsPageCollection } from '../src/types/contracts.js'
import type { CopyPagePlan } from '../src/types/endpoints.js'
import { createIntegrationHarness } from './harness.js'

let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let manager: NonNullable<PayloadRequest['user']>
let reader: NonNullable<PayloadRequest['user']>
const createChecks: Array<{ user?: string; slug?: unknown }> = []
const path = '/xp/experiments/:id/duplicate-original'
const canCreate = 'copy-manager@example.test'
let loseTransactionAt: string | undefined
const hero: Block = { slug: 'hero', fields: [
  { name: 'heading', type: 'text', hooks: { beforeDuplicate: [({ value }) => value + '!'] } },
] }

function pageCollection(slug: string, extra: CollectionConfig['fields'] = []): CollectionConfig {
  return { slug, versions: { drafts: true }, admin: { useAsTitle: 'title' }, fields: [
    { name: 'slug', type: 'text', required: true, unique: true },
    { name: 'title', type: 'text', required: true },
    ...extra,
  ] }
}

function registration(slug: string, prefix = '/', copy?: ExperimentsPageCollection['copy']): ExperimentsPageCollection {
  return {
    slug, copy,
    pathOf: doc => typeof doc.slug === 'string' ? prefix + doc.slug : null,
    findByPath: async (path, req) => {
      if (!path.startsWith(prefix)) return null
      const { docs } = await req.payload.find({ collection: slug, req, overrideAccess: false, depth: 0, limit: 1,
        where: { and: [{ _status: { equals: 'published' } }, { slug: { equals: path.slice(prefix.length) } }] } })
      return docs[0] ? { id: docs[0].id, published: true } : null
    },
  }
}

beforeAll(async () => {
  harness = await createIntegrationHarness({
    manage: ({ req }) => Boolean(req.user),
    localization: { locales: ['en', 'es'], defaultLocale: 'en' },
    blocks: { collections: [{ slug: 'pages', field: 'layout' }] },
    collections: [{
      slug: 'pages', versions: { drafts: true }, admin: { useAsTitle: 'title' },
      access: { read: ({ req }) => Boolean(req.user), create: ({ req, data }) => {
        createChecks.push({ user: req.user?.email ?? undefined, slug: data?.slug })
        return req.user?.email === canCreate
      } },
      hooks: {
        beforeChange: [async ({ data, req }) => {
          if (data.slug !== 'orphan-variant-a' && data.slug !== 'orphan-throw-variant-a') return data
          // Simulate a host hook that swallows a nested Payload error. In the
          // throwing case a shallow request copy leaves the original ID set.
          const nestedReq = data.slug === 'orphan-throw-variant-a' ? { ...req } : req
          try {
            await req.payload.create({ collection: 'manual-pages', req: nestedReq, overrideAccess: false, data: { slug: 'nested', title: 'Nested' } })
          } catch (cause) {
            if (!(cause instanceof Forbidden)) throw cause
          }
          return data
        }],
        afterChange: [({ doc }) => {
          if (doc.slug === 'orphan-throw-variant-a') throw new Error('Host hook failed after create')
          return doc
        }],
      },
      fields: [
        { name: 'slug', type: 'text', required: true, unique: true },
        { name: 'title', type: 'text', required: true, hooks: { beforeDuplicate: [({ value }) => value + ' (Copy)'] } },
        { name: 'isHomepage', type: 'checkbox' },
        { name: 'reference', type: 'relationship', relationTo: 'users' },
        { name: 'layout', type: 'blocks', blocks: [hero, createExperimentBlock({ blocks: [hero] })] },
      ],
    },
    { ...pageCollection('manual-pages'), access: { create: () => false } },
    pageCollection('protected-pages', [{ name: 'internal', type: 'text', access: { read: () => false } }]),
    pageCollection('localized-pages', [{ name: 'heading', type: 'text', localized: true }]),
    { ...pageCollection('posts'), dbName: 'host_posts' },
    pageCollection('catalog', [{ name: 'referenceNumber', label: 'Reference number', type: 'number', unique: true, required: true }]),
    ],
    pages: { collections: [{
      slug: 'pages', pathOf: doc => doc.isHomepage ? '/' : typeof doc.slug === 'string' ? `/${doc.slug}` : null,
      copy: { overrides: doc => doc.slug === 'copy-declined' ? null : {} },
      findByPath: async (path, req) => {
        const result = await req.payload.find({ collection: 'pages', req, overrideAccess: false, draft: false, depth: 0, limit: 1,
          where: { and: [{ _status: { equals: 'published' } }, path === '/' ? { isHomepage: { equals: true } } : { slug: { equals: path.slice(1) } }] } })
        if (req.transactionID && path === loseTransactionAt) {
          const draft = await req.payload.find({ collection: 'pages', req, overrideAccess: false, draft: false, depth: 0, limit: 1,
            where: { and: [{ _status: { equals: 'draft' } }, { slug: { equals: path.slice(1) } }] } })
          if (draft.docs.length) await killTransaction(req)
        }
        const page = result.docs[0]
        return page ? { id: page.id, published: true } : null
      },
    },
    registration('manual-pages'),
    registration('protected-pages', '/', true),
    registration('localized-pages', '/', true),
    registration('posts', '/blog/', true),
    registration('catalog', '/', true),
    ] },
  })
  const users = await Promise.all([canCreate, 'copy-reader@example.test'].map(email => harness.payload.create({
    collection: 'users', overrideAccess: true, data: { email, password: 'integration-only-password' },
  })))
  manager = { ...users[0]!, collection: 'users' }
  reader = { ...users[1]!, collection: 'users' }
})
afterAll(async () => { await harness?.teardown() })

async function experiment(slug: string, original: string, pageCollection = 'pages') {
  return harness.payload.create({ collection: 'xp-experiments', overrideAccess: false, user: manager, data: {
    slug, name: slug, kind: 'page', unitType: 'visitor', exposurePolicy: 'pageview', pageCollection,
    arms: [
      { key: 'control', kind: 'control', label: 'Original', weight: 50, pageTarget: original },
      { key: 'variantA', kind: 'variant', label: 'Variant A', weight: 50 },
    ],
  } })
}

async function invoke(user: typeof manager, id: string | number, plan?: CopyPagePlan) {
  const method = plan ? 'POST' : 'GET'
  const req = await createLocalReq({ user, req: { method, routeParams: { id: String(id) },
    url: `https://host.test/api/xp/experiments/${id}/duplicate-original?arm=variantA`, headers: new Headers(plan ? { [XP_IF_UPDATED_AT_HEADER]: plan.updatedAt } : {}),
    ...(plan ? { data: { ...plan, arm: 'variantA' } } : {}),
  } }, harness.payload)
  return harness.payload.config.endpoints.find(endpoint => endpoint.path === path && endpoint.method === method.toLowerCase())!.handler(req)
}

async function pickerAt(collection: string, path: string) {
  const picker = harness.payload.config.endpoints.find(endpoint => endpoint.path === '/xp/pages')!
  const query = new URLSearchParams({ collection, path })
  const req = await createLocalReq({ user: manager, req: {
    method: 'GET', url: `https://host.test/api/xp/pages?${query}`, headers: new Headers(),
  } }, harness.payload)
  return (await picker.handler(req)).json()
}

test('duplication skips occupied addresses, clears the homepage flag, runs native hooks and selects exactly one draft', async () => {
  const original = await harness.payload.create({ collection: 'pages', overrideAccess: true, depth: 0, data: {
    _status: 'published', slug: 'home', title: 'Home', isHomepage: true, reference: manager.id, layout: [{ blockType: 'hero', heading: 'Welcome' }],
  } })
  await harness.payload.create({ collection: 'pages', overrideAccess: true, draft: true, data: { slug: 'home-variant-a', title: 'Existing draft' } })
  const doc = await experiment('home-test', '/')
  const preview = await invoke(manager, doc.id)
  const plan = await preview.json()
  expect(preview.status, JSON.stringify(plan)).toBe(200)
  expect(plan).toMatchObject({ title: 'Home', path: '/home-variant-a-2' })
  expect(createChecks).toEqual([])
  const results = await Promise.all([invoke(manager, doc.id, plan), invoke(manager, doc.id, plan)])
  expect(results.map(result => result.status).sort()).toEqual([200, 409])
  const payload = await results.find(result => result.ok)!.json()
  expect(payload.doc.arms[1].pageTarget).toBe(plan.path)
  const copy = await harness.payload.findByID({ collection: 'pages', id: payload.copy.id, overrideAccess: false, user: manager, depth: 0, draft: false })
  expect(copy).toMatchObject({ slug: 'home-variant-a-2', title: 'Home', isHomepage: false, reference: manager.id, _status: 'draft',
    layout: [{ blockType: 'hero', heading: 'Welcome!' }] })
  expect(copy.layout[0].id).not.toBe(original.layout[0].id)
  expect(createChecks).toEqual([{ user: canCreate, slug: 'home-variant-a-2' }])
  expect(await pickerAt('pages', plan.path)).toMatchObject({ docs: [{ id: copy.id, title: 'Home', published: false }] })
})

test('a manager without collection create permission gets the manual reason and no page is written', async () => {
  await harness.payload.create({ collection: 'pages', overrideAccess: true, data: { _status: 'published', slug: 'about', title: 'About' } })
  const doc = await experiment('about-test', '/about')
  const preview = await invoke(reader, doc.id)
  expect(preview.status).toBe(200)
  const result = await invoke(reader, doc.id, await preview.json())
  expect(result.status).toBe(422)
  expect(await result.json()).toMatchObject({ errors: [{ code: 'copy-no-access', message: expect.stringContaining("can't create") }] })
  expect(createChecks.at(-1)).toEqual({ user: reader.email, slug: 'about-variant-a' })
  const { docs } = await harness.payload.find({ collection: 'pages', overrideAccess: false, user: manager, draft: true, where: { slug: { equals: 'about-variant-a' } } })
  expect(docs).toEqual([])
  const stored = await harness.payload.findByID({ collection: 'xp-experiments', id: doc.id, overrideAccess: false, user: manager })
  expect(stored.arms[1].pageTarget).toBeFalsy()
})

test('a host lookup that loses the owned transaction cannot select a rolled-back page', async () => {
  await harness.payload.create({ collection: 'pages', overrideAccess: true, data: { _status: 'published', slug: 'lost', title: 'Lost' } })
  const doc = await experiment('lost-transaction', '/lost')
  const preview = await invoke(manager, doc.id)
  expect(preview.status).toBe(200)
  const plan = await preview.json()
  loseTransactionAt = plan.path
  try {
    const result = await invoke(manager, doc.id, plan)
    expect(result.status).toBe(500)
    expect(await result.json()).toMatchObject({ errors: [{ code: 'transaction-lost' }] })
    const pages = await harness.payload.find({ collection: 'pages', overrideAccess: false, user: manager, draft: true,
      where: { slug: { equals: 'lost-variant-a' } } })
    expect(pages.docs).toEqual([])
    const stored = await harness.payload.findByID({ collection: 'xp-experiments', id: doc.id, overrideAccess: false, user: manager })
    expect(stored.arms[1].pageTarget).toBeFalsy()
  } finally { loseTransactionAt = undefined }
})

test.each(['orphan', 'orphan-throw'])('a swallowed host error reports the surviving draft for %s', async slug => {
  await publish('pages', slug, { title: 'Lost copy' })
  const doc = await experiment(`test-${slug}`, `/${slug}`)
  const preview = await invoke(manager, doc.id)
  const plan = await preview.json()
  expect(preview.status, JSON.stringify(plan)).toBe(200)
  const result = await invoke(manager, doc.id, plan)
  const body = await result.json()
  expect(result.status, JSON.stringify(body)).toBe(500)
  const copies = await harness.payload.find({ collection: 'pages', overrideAccess: false, user: manager, draft: false,
    where: { slug: { equals: `${slug}-variant-a` } } })
  expect(copies.docs).toMatchObject([{ title: 'Lost copy', _status: 'draft' }])
  expect(body).toMatchObject({ errors: [{ code: 'copy-orphaned',
    message: `Something went wrong while copying, but a page was made: Lost copy (/${slug}-variant-a). Choose it in the page list, or delete it in Pages.`,
    detail: { collection: 'pages', pages: [{ id: copies.docs[0]!.id, title: 'Lost copy', path: `/${slug}-variant-a` }] },
  }] })
  const saved = await harness.payload.findByID({ collection: 'xp-experiments', id: doc.id, overrideAccess: false, user: manager })
  expect(saved.arms[1].pageTarget).toBeFalsy()
})

function publish(collection: string, slug: string, fields: Record<string, unknown> = {}) {
  return harness.payload.create({ collection, overrideAccess: true, data: { _status: 'published', slug, title: slug, ...fields } })
}

test.each([
  { collection: 'manual-pages', slug: 'manual', code: 'copy-not-enabled', message: PAGE_COPY.copyNotEnabled },
  { collection: 'protected-pages', slug: 'protected', code: 'copy-unavailable', message: PAGE_COPY.copyProtected },
  { collection: 'localized-pages', slug: 'localized', code: 'copy-unavailable', message: PAGE_COPY.copyLocalized() },
  { collection: 'pages', slug: 'copy-declined', code: 'copy-unavailable', message: PAGE_COPY.copyUnavailable },
])('$collection refuses $slug at planning and confirmation', async ({ collection, slug, code, message }) => {
  const original = await publish(collection, slug)
  const doc = await experiment(`test-${slug}`, `/${slug}`, collection)
  const plan = { title: slug, path: `/${slug}-variant-a`, phase: 0, originalId: original.id,
    originalUpdatedAt: original.updatedAt, updatedAt: doc.updatedAt }
  for (const confirmation of [undefined, plan]) {
    const result = await invoke(manager, doc.id, confirmation)
    expect(result.status).toBe(422)
    expect(await result.json()).toMatchObject({ errors: [{ code, message }] })
  }
  const { docs } = await harness.payload.find({ collection, overrideAccess: false, user: manager,
    where: { slug: { equals: `${slug}-variant-a` } } })
  expect(docs).toEqual([])
})

test('a new pending draft on the Original invalidates an existing plan', async () => {
  const original = await publish('pages', 'pending')
  const doc = await experiment('pending-draft', '/pending')
  const preview = await invoke(manager, doc.id)
  expect(preview.status).toBe(200)
  await harness.payload.update({ collection: 'pages', id: original.id, overrideAccess: true, draft: true, data: { title: 'Pending edits' } })
  const result = await invoke(manager, doc.id, await preview.json())
  expect(result.status).toBe(422)
  expect(await result.json()).toMatchObject({ errors: [{ message: PAGE_COPY.copyOriginal() }] })
  const { docs } = await harness.payload.find({ collection: 'pages', overrideAccess: false, user: manager,
    where: { slug: { equals: 'pending-variant-a' } } })
  expect(docs).toEqual([])
})

test('an Experiment block on the published Original refuses copying', async () => {
  await publish('pages', 'embedded', { layout: [{ blockType: 'xpExperiment', experiment: 'other-test' }] })
  const doc = await experiment('embedded-test', '/embedded')
  const result = await invoke(manager, doc.id)
  expect(result.status).toBe(422)
  expect(await result.json()).toMatchObject({ errors: [{ message: PAGE_COPY.copyEmbeddedTest() }] })
})

test('a required unique non-address value rolls back both the draft and test edit', async () => {
  await publish('catalog', 'unique', { referenceNumber: 42 })
  const doc = await experiment('unique-field', '/unique', 'catalog')
  const preview = await invoke(manager, doc.id)
  expect(preview.status).toBe(200)
  const result = await invoke(manager, doc.id, await preview.json())
  const body = await result.json()
  expect(result.status, JSON.stringify(body)).toBe(422)
  expect(body).toMatchObject({ errors: [{ code: 'copy-unique-field', message: PAGE_COPY.copyUnique }] })
  const copies = await harness.payload.find({ collection: 'catalog', overrideAccess: false, user: manager,
    where: { slug: { equals: 'unique-variant-a' } } })
  const versions = await harness.payload.findVersions({ collection: 'catalog', overrideAccess: true,
    where: { 'version.slug': { equals: 'unique-variant-a' } } })
  expect(copies.docs).toEqual([])
  expect(versions.docs).toEqual([])
  const saved = await harness.payload.findByID({ collection: 'xp-experiments', id: doc.id, overrideAccess: false, user: manager })
  expect(saved.arms[1].pageTarget).toBeFalsy()
})

test('a fixed route prefix plans and saves a new slug within that prefix', async () => {
  await publish('posts', 'news')
  const doc = await experiment('prefixed', '/blog/news', 'posts')
  const preview = await invoke(manager, doc.id)
  const plan = await preview.json()
  expect(preview.status, JSON.stringify(plan)).toBe(200)
  expect(plan.path).toBe('/blog/news-variant-a')
  const result = await invoke(manager, doc.id, plan)
  const body = await result.json()
  expect(result.status, JSON.stringify(body)).toBe(200)
  const copy = await harness.payload.findByID({ collection: 'posts', id: body.copy.id, overrideAccess: false, user: manager })
  expect(copy).toMatchObject({ slug: 'news-variant-a', _status: 'draft' })
  expect(body.doc.arms[1].pageTarget).toBe(plan.path)
  expect(await pickerAt('posts', plan.path)).toMatchObject({ docs: [{ id: copy.id, path: plan.path, published: false }] })
})
