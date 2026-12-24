import type { Field, PayloadRequest } from 'payload'
import { expect, test, vi } from 'vitest'
import { XP_IF_UPDATED_AT_HEADER } from '../../src/constants.js'
import { handleDuplicateOriginal, preparePageCopy } from '../../src/endpoints/duplicateOriginal.js'
import { PAGE_COPY } from '../../src/testSurface/copy/pages.js'
import type { ExperimentsPageCollection } from '../../src/types/contracts.js'
import { createFakeExecutor } from '../_fakes/executor.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'
import { sampleOptions } from '../collections/fixtures.js'

const published = { id: 10, slug: 'news', title: 'News', updatedAt: '2026-12-02T11:00:00.000Z', _status: 'published' }
const testDoc = {
  id: 1, phase: 0, updatedAt: published.updatedAt, pageCollection: 'pages', kind: 'page', status: 'draft',
  arms: [{ key: 'control', kind: 'control', pageTarget: '/blog/news' }, { key: 'variantA', kind: 'variant' }],
}

function setup({ copy = true, extra = [], original = published, latest = original, originalPath = '/blog/news', pathOf, controlLabel }: {
  copy?: ExperimentsPageCollection['copy']
  extra?: Field[]
  latest?: typeof published
  original?: typeof published
  originalPath?: string
  pathOf?: ExperimentsPageCollection['pathOf']
  controlLabel?: string
} = {}) {
  const config = { slug: 'pages', admin: { useAsTitle: 'title' }, versions: { drafts: true },
    fields: [{ name: 'slug', type: 'text', unique: true }, { name: 'title', type: 'text' }, ...extra] }
  const findByPath = vi.fn(async (path: string) => path === originalPath ? { id: published.id, published: true } : null)
  const findByID = vi.fn(async ({ draft }: { draft: boolean }) => draft ? latest : original)
  const localization = { defaultLocale: 'en', localeCodes: ['en', 'es'] }
  const req = { payload: { config: { collections: [config], localization }, collections: { pages: { config } },
    findByID, find: vi.fn(async () => ({ docs: [] })) } } as unknown as PayloadRequest
  const registration: ExperimentsPageCollection = { slug: 'pages', copy, findByPath, pathOf: pathOf ?? (doc => '/blog/' + doc.slug) }
  const options = { ...sampleOptions(), pages: { collections: [registration] }, blocks: { collections: [{ slug: 'pages', field: 'layout' }] } }
  const doc = { ...testDoc, arms: [{ ...testDoc.arms[0], pageTarget: originalPath, label: controlLabel }, testDoc.arms[1]] }
  return { req, registration, findByPath, findByID, plan: () => preparePageCopy(req, options, doc, 'variantA') }
}

test('no opt-in refuses planning before reading the Original', async () => {
  const { registration, findByPath, findByID, plan } = setup()
  delete registration.copy
  await expect(plan()).rejects.toMatchObject({ code: 'copy-not-enabled' })
  expect(findByPath).not.toHaveBeenCalled()
  expect(findByID).not.toHaveBeenCalled()
})

test.each([
  { field: { name: 'secret', type: 'text', access: { read: () => false } }, message: PAGE_COPY.copyProtected },
  { field: { name: 'titleInLocale', type: 'text', localized: true }, message: PAGE_COPY.copyLocalized() },
] satisfies Array<{ field: Field; message: string }>)('refuses copying with $field.name', async ({ field, message }) => {
  const { plan, findByID } = setup({ extra: [field] })
  await expect(plan()).rejects.toMatchObject({ message })
  expect(findByID).not.toHaveBeenCalled()
})

test('refuses a pending draft on the Original', async () => {
  const { plan } = setup({ latest: { ...published, _status: 'draft' } })
  await expect(plan()).rejects.toMatchObject({ message: PAGE_COPY.copyOriginal() })
})

test('refuses a registered Experiment block on the Original', async () => {
  const original = { ...published, layout: [{ blockType: 'xpExperiment', experiment: 'active-test' }] }
  const { plan } = setup({ original, latest: original })
  await expect(plan()).rejects.toMatchObject({ message: PAGE_COPY.copyEmbeddedTest() })
})

test('copy refusal identifies a pending draft by the saved control label', async () => {
  const { plan } = setup({ latest: { ...published, _status: 'draft' }, controlLabel: 'Control' })
  await expect(plan()).rejects.toMatchObject({ message: 'Control needs a published page with no pending edits before it can be copied here.' })
})

test('the locked stale-edit refusal uses the control label read inside the transaction', async () => {
  const updatedAt = '2026-12-02T12:00:00.000Z'
  const executor = createFakeExecutor({ results: [
    { rows: [] }, // Experiment lock.
    { rows: [{ xid: '10' }] },
    { rows: [] }, // Page path lock.
    { rows: [{ updatedAt }] },
  ] })
  const current = { ...testDoc, id: '1', updatedAt, arms: [{ ...testDoc.arms[0]!, label: 'Old hero' }, testDoc.arms[1]!] }
  const before = { ...current, updatedAt: testDoc.updatedAt, arms: [{ ...current.arms[0]!, label: 'Earlier hero' }, current.arms[1]!] }
  const findByID = vi.fn().mockResolvedValueOnce(before).mockResolvedValueOnce(current)
  const duplicate = vi.fn()
  const payload = fakePayload({ executor, overrides: { findByID, duplicate } })
  const req = fakeReq({ payload, routeParams: { id: '1' }, headers: { [XP_IF_UPDATED_AT_HEADER]: before.updatedAt }, body: JSON.stringify({
    arm: 'variantA', phase: before.phase, updatedAt: before.updatedAt, path: '/blog/news-variant-a', title: 'News',
    originalId: published.id, originalUpdatedAt: published.updatedAt,
  }) })

  await expect(handleDuplicateOriginal(req, { options: sampleOptions() })).rejects.toMatchObject({
    code: 'stale-edit', status: 409,
    message: 'The test, Old hero, or the proposed address changed. Check the latest details before making the copy.',
  })
  expect(executor.calls.at(-1)?.text).toContain('FOR NO KEY UPDATE')
  expect(payload.dbCalls.map(call => call.method)).toEqual(['beginTransaction', 'rollbackTransaction'])
  expect(duplicate).not.toHaveBeenCalled()
})

test('an overrides callback can decline the proposed address', async () => {
  const overrides = vi.fn(() => null)
  const { req, plan } = setup({ copy: { overrides } })
  await expect(plan()).rejects.toMatchObject({ message: PAGE_COPY.copyUnavailable })
  expect(overrides).toHaveBeenCalledWith(published, { req, path: '/blog/news-variant-a', suffix: '-variant-a' })
})

test('a fixed route prefix keeps the address prefix out of the slug', async () => {
  const { plan } = setup()
  await expect(plan()).resolves.toMatchObject({ plan: { path: '/blog/news-variant-a' }, data: { slug: 'news-variant-a' } })
})

test('a homepage in a folder keeps its folder path and gets its own segment', async () => {
  const original = { ...published, slug: 'admissions/home', isHomepage: true, pageSegment: 'home' }
  const { plan } = setup({ original, originalPath: '/', pathOf: doc => doc.isHomepage ? '/' : '/' + doc.slug,
    extra: [{ name: 'isHomepage', type: 'checkbox' }, { name: 'pageSegment', type: 'text' }] })
  await expect(plan()).resolves.toMatchObject({ plan: { path: '/admissions/home-variant-a' },
    data: { slug: 'admissions/home-variant-a', isHomepage: false, pageSegment: 'home-variant-a' } })
})

test('a path that cannot be inferred has a specific address refusal', async () => {
  const { plan } = setup({ pathOf: () => '/blog/news' })
  await expect(plan()).rejects.toMatchObject({ message: PAGE_COPY.copyAddress })
})

test('planning leaves a required unique non-address field to Payload or the host override', async () => {
  const extra: Field[] = [{ name: 'referenceNumber', type: 'number', unique: true, required: true }]
  const original = { ...published, referenceNumber: 42 }
  const automatic = setup({ extra, original }).plan
  const customized = setup({ extra, original, copy: { overrides: () => ({ referenceNumber: 43, title: 'Variant' }) } }).plan
  const inferred = await automatic()
  expect(inferred.data).not.toHaveProperty('referenceNumber')
  await expect(customized()).resolves.toMatchObject({ plan: { title: 'Variant' }, data: { referenceNumber: 43 } })
})
