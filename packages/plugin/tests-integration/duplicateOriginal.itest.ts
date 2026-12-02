import { createLocalReq, killTransaction, type PayloadRequest } from 'payload'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { XP_IF_UPDATED_AT_HEADER } from '../src/constants.js'
import type { CopyPagePlan } from '../src/types/endpoints.js'
import { createIntegrationHarness } from './harness.js'

let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let manager: NonNullable<PayloadRequest['user']>
let reader: NonNullable<PayloadRequest['user']>
const createChecks: Array<{ user?: string; slug?: unknown }> = []
const path = '/xp/experiments/:id/duplicate-original'
const canCreate = 'copy-manager@example.test'
let loseTransactionAt: string | undefined

beforeAll(async () => {
  harness = await createIntegrationHarness({
    manage: ({ req }) => Boolean(req.user),
    collections: [{
      slug: 'pages', versions: { drafts: true }, admin: { useAsTitle: 'title' },
      access: { read: ({ req }) => Boolean(req.user), create: ({ req, data }) => {
        createChecks.push({ user: req.user?.email, slug: data?.slug })
        return req.user?.email === canCreate
      } },
      fields: [
        { name: 'slug', type: 'text', required: true, unique: true },
        { name: 'title', type: 'text', required: true, hooks: { beforeDuplicate: [({ value }) => value + ' (Copy)'] } },
        { name: 'isHomepage', type: 'checkbox' },
        { name: 'reference', type: 'relationship', relationTo: 'users' },
        { name: 'layout', type: 'blocks', blocks: [{ slug: 'hero', fields: [
          { name: 'heading', type: 'text', hooks: { beforeDuplicate: [({ value }) => value + '!'] } },
        ] }] },
      ],
    }],
    pages: { collections: [{
      slug: 'pages', pathOf: doc => doc.isHomepage ? '/' : typeof doc.slug === 'string' ? `/${doc.slug}` : null,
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
    }] },
  })
  const users = await Promise.all([canCreate, 'copy-reader@example.test'].map(email => harness.payload.create({
    collection: 'users', overrideAccess: true, data: { email, password: 'integration-only-password' },
  })))
  manager = { ...users[0]!, collection: 'users' }
  reader = { ...users[1]!, collection: 'users' }
})
afterAll(async () => { await harness?.teardown() })

async function experiment(slug: string, original: string) {
  return harness.payload.create({ collection: 'xp-experiments', overrideAccess: false, user: manager, data: {
    slug, name: slug, kind: 'page', unitType: 'visitor', exposurePolicy: 'pageview', pageCollection: 'pages',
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
  const picker = harness.payload.config.endpoints.find(endpoint => endpoint.path === '/xp/pages')!
  const pickerReq = await createLocalReq({ user: manager, req: {
    method: 'GET', url: `https://host.test/api/xp/pages?collection=pages&path=${encodeURIComponent(plan.path)}`, headers: new Headers(),
  } }, harness.payload)
  expect(await (await picker.handler(pickerReq)).json()).toMatchObject({ docs: [{ id: copy.id, title: 'Home', published: false }] })
})

test('a manager without collection create permission gets the manual reason and no page is written', async () => {
  await harness.payload.create({ collection: 'pages', overrideAccess: true, data: { _status: 'published', slug: 'about', title: 'About' } })
  const doc = await experiment('about-test', '/about')
  const preview = await invoke(reader, doc.id)
  expect(preview.status).toBe(200)
  const result = await invoke(reader, doc.id, await preview.json())
  expect(result.status).toBe(422)
  expect(await result.json()).toMatchObject({ errors: [{ code: 'copy-unavailable', message: expect.stringContaining("can't create") }] })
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
    expect(await result.json()).toMatchObject({ errors: [{ code: 'commit-unverified' }] })
    const pages = await harness.payload.find({ collection: 'pages', overrideAccess: false, user: manager, draft: true,
      where: { slug: { equals: 'lost-variant-a' } } })
    expect(pages.docs).toEqual([])
    const stored = await harness.payload.findByID({ collection: 'xp-experiments', id: doc.id, overrideAccess: false, user: manager })
    expect(stored.arms[1].pageTarget).toBeFalsy()
  } finally { loseTransactionAt = undefined }
})
