import { createPayloadRequest, type CollectionConfig, type PayloadRequest } from 'payload'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createIntegrationHarness } from './harness.js'
import { decide } from '../src/transitions/decide.js'
import { makeContent } from '../src/transitions/makeContent.js'
import { start } from '../src/transitions/start.js'
import type { ResolvedOptions } from '../src/types/contracts.js'

// Train-only: exp-core runs this against disposable Postgres, never in a lane.
let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let creatorReq: PayloadRequest
let managerReq: PayloadRequest
type HostWrite = { collection: string; req: PayloadRequest; overrideAccess: boolean | undefined; draft: boolean | undefined; data: Record<string, unknown> }
const writes: HostWrite[] = []

function pages(slug: string, extra: Partial<CollectionConfig> = {}): CollectionConfig {
  return {
    slug, versions: { drafts: true },
    access: { create: ({ req }) => Boolean(req.user), read: ({ req }) => Boolean(req.user),
      update: ({ req }) => req.user?.id === managerReq?.user?.id,
      delete: () => false, readVersions: ({ req }) => Boolean(req.user), unlock: () => false },
    fields: [{ name: 'title', type: 'text' }, { name: 'content', type: 'json' }],
    hooks: { beforeOperation: [({ args, operation, req }) => {
      if (operation !== 'update' || !('data' in args)) return
      // Capture before Payload strips client authorship and stamps the actor.
      // These are real Local API writes; no Payload operation is mocked.
      writes.push({ collection: slug, req, overrideAccess: args.overrideAccess,
        draft: 'draft' in args ? args.draft : undefined, data: structuredClone(args.data) })
    }] },
    ...extra,
  }
}

beforeAll(async () => {
  harness = await createIntegrationHarness({
    collections: [
      // Deliberately leave authorship unset: v4 adds both managed fields.
      pages('mc-pages'),
      pages('mc-locked-pages', { fields: [{ name: 'title', type: 'text' }, { name: 'content', type: 'json' },
        { name: 'locked', type: 'text', access: { update: () => false } }] }),
      pages('mc-legacy-pages', { authorship: false }),
    ],
    puckCollections: ['mc-pages', 'mc-locked-pages', 'mc-legacy-pages'].map(slug => ({ slug, field: 'content' })),
  })
  const { payload } = harness
  const creator = await payload.create({ collection: 'users', overrideAccess: true,
    data: { email: 'mc-creator@example.test', password: 'integration-creator-password' } })
  const manager = await payload.create({ collection: 'users', overrideAccess: true,
    data: { email: 'mc-manager@example.test', password: 'integration-manager-password' } })
  creatorReq = await createPayloadRequest({ payload, user: { ...creator, collection: 'users' } })
  managerReq = await createPayloadRequest({ payload, user: { ...manager, collection: 'users' } })
}, 60_000)
afterAll(async () => { await harness?.teardown() })

async function setup(collection: string, name: string, locked = false) {
  const { payload } = harness
  const options = payload.config.custom!.xp as ResolvedOptions
  const metric = await payload.create({ collection: 'xp-metrics', req: managerReq, overrideAccess: true,
    data: { name, slug: name, source: 'binomial', direction: 'increase' } })
  const experiment = await payload.create({ collection: 'xp-experiments', req: managerReq, overrideAccess: true, data: {
    name, slug: name, kind: 'block', unitType: 'visitor', allocation: 100, exposurePolicy: 'render',
    arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50, slot: 'control' },
      { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50, slot: 'variantA' }],
    metrics: { primary: metric.id }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
  const text = (value: string) => ({ type: 'Text', props: { id: 'text', text: value } })
  const content = (original: string, winner: string) => ({ content: [{ type: 'ExperimentSlot', props: {
    id: 'slot', experiment: { id: String(experiment.id), slug: name },
    control: [text(original)], variantA: [text(winner)],
  } }] })
  const page = await payload.create({ collection, req: creatorReq, overrideAccess: false, draft: false,
    data: { title: 'Published title', content: content('Published original', 'Published winner'), _status: 'published',
      ...(locked ? { locked: 'Published protected value' } : {}) } })
  // Seed a distinct unpublished version as the creator. Setup alone bypasses
  // access so the permanently update-denied normal field can differ in a draft.
  await payload.update({ collection, id: page.id, req: creatorReq, overrideAccess: true, draft: true,
    data: { title: 'Draft title', content: content('Draft original', 'Draft winner'), _status: 'draft',
      ...(locked ? { locked: 'Draft protected value' } : {}) } })
  await start(managerReq, { experimentId: experiment.id, options })
  await decide(managerReq, { experimentId: experiment.id, winnerArm: 'variantA', note: 'Ship the selected content', confirmation: 'Variant A' })
  writes.length = 0
  const read = (draft: boolean) => payload.findByID({ collection, id: page.id, req: managerReq,
    overrideAccess: false, depth: 0, draft })
  const versions = () => payload.findVersions({ collection, req: managerReq, overrideAccess: false, depth: 0,
    where: { parent: { equals: page.id } }, pagination: false, sort: 'id' })
  return { page, read, versions, ship: () => makeContent(managerReq, { experimentId: experiment.id, options }),
    publishedWinner: { content: [text('Published winner')] }, draftWinner: { content: [text('Draft winner')] } }
}

function expectManagerWrites(collection: string) {
  expect(writes).toHaveLength(2)
  expect(writes.map(write => write.draft)).toEqual([false, true])
  for (const write of writes) {
    expect(write.collection).toBe(collection)
    expect(write.req).toBe(managerReq)
    expect(write.overrideAccess).toBe(false)
    expect(write.data).not.toHaveProperty('createdBy')
    expect(write.data).not.toHaveProperty('updatedBy')
  }
}

test('default v4 authorship preserves the creator and stamps the manager on published and draft content', async () => {
  const f = await setup('mc-pages', 'mc-authorship')
  const creator = { relationTo: 'users', value: creatorReq.user!.id }
  const manager = { relationTo: 'users', value: managerReq.user!.id }
  expect(creator).not.toEqual(manager)
  for (const draft of [false, true]) expect(await f.read(draft)).toMatchObject({ createdBy: creator, updatedBy: creator })

  const result = await f.ship()
  expect(result.docs).toEqual([{ collection: 'mc-pages', id: f.page.id, ok: true }])
  expect(result.doc.status).toBe('archived')
  expectManagerWrites('mc-pages')
  // beta.6's setUpdatedBy stamps req.user whenever overrideAccess is false;
  // setCreatedBy returns the previous value on update.
  expect(await f.read(false)).toMatchObject({ _status: 'published', title: 'Published title', content: f.publishedWinner,
    createdBy: creator, updatedBy: manager })
  expect(await f.read(true)).toMatchObject({ _status: 'draft', title: 'Draft title', content: f.draftWinner,
    createdBy: creator, updatedBy: manager })
})

test('a normal update-denied field refuses before either host write and preserves every version', async () => {
  const f = await setup('mc-locked-pages', 'mc-field-denied', true)
  const published = await f.read(false)
  const draft = await f.read(true)
  expect(published.locked).toBe('Published protected value')
  expect(draft.locked).toBe('Draft protected value')
  const versions = await f.versions()
  expect(versions.totalDocs).toBeGreaterThanOrEqual(2)

  const result = await f.ship()
  // Content reports carry reason codes, not host or refusal messages (main, 0.3.0).
  expect(result.docs).toEqual([{ collection: 'mc-locked-pages', id: f.page.id, ok: false, detail: 'validation', error: 'validation' }])
  expect(result.doc.status).toBe('decided')
  expect(writes).toEqual([])
  expect((await f.read(false)).updatedAt).toBe(published.updatedAt)
  expect((await f.read(true)).updatedAt).toBe(draft.updatedAt)
  expect(await f.read(false)).toEqual(published)
  expect(await f.read(true)).toEqual(draft)
  expect(await f.versions()).toEqual(versions)
})

test('authorship false writes winning content without introducing authorship fields', async () => {
  const f = await setup('mc-legacy-pages', 'mc-authorship-off')
  const config = harness.payload.config.collections.find(collection => collection.slug === 'mc-legacy-pages')!
  expect(config.authorship).toMatchObject({ createdBy: false, updatedBy: false })
  for (const key of ['createdBy', 'updatedBy']) {
    expect(config.fields.some(field => 'name' in field && field.name === key)).toBe(false)
    expect(await f.read(false)).not.toHaveProperty(key)
    expect(await f.read(true)).not.toHaveProperty(key)
  }

  const result = await f.ship()
  expect(result.docs).toEqual([{ collection: 'mc-legacy-pages', id: f.page.id, ok: true }])
  expect(result.doc.status).toBe('archived')
  expectManagerWrites('mc-legacy-pages')
  expect(await f.read(false)).toMatchObject({ _status: 'published', title: 'Published title', content: f.publishedWinner })
  expect(await f.read(true)).toMatchObject({ _status: 'draft', title: 'Draft title', content: f.draftWinner })
  for (const key of ['createdBy', 'updatedBy']) {
    expect(await f.read(false)).not.toHaveProperty(key)
    expect(await f.read(true)).not.toHaveProperty(key)
  }
})
