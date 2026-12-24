import { placementLocaleContent } from '../../src/blocks/placementLocale.js'
import { readFileSync } from 'node:fs'
import { commitTransaction, initTransaction, isolateObjectProperty, killTransaction } from 'payload'
import type { CollectionAfterOperationHook, CollectionBeforeChangeHook, CollectionBeforeDeleteHook, CollectionBeforeOperationHook } from 'payload'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { pageGuardAfterChange, pageGuardAfterOperation, pageGuardEnterOperation, pageGuardOperationScope, pageGuardBeforeChange, pageGuardBeforeDelete, pageGuardBeforeOperation } from '../../src/hooks/pageGuard.js'
import { blockRemovalRule } from '../../src/hooks/blockRemovalRule.js'
import * as locks from '../../src/db/locks.js'
import * as placements from '../../src/transitions/placements.js'
import { pendingBlockRemovalCopy, bulkBlockRemovalCopy, pageGuardCopy } from '../../src/testSurface/copy/readiness.js'
import { fakePayload } from '../_fakes/payload.js'
import { cloneWhere } from '../_fakes/cloneWhere.js'
import { fakeReq } from '../_fakes/req.js'
import { createFakeExecutor } from '../_fakes/executor.js'
import { sampleOptions } from './fixtures.js'
import { placementDocumentKey } from '../../src/blocks/placementLocale.js'

afterEach(() => { vi.restoreAllMocks(); pageGuardOperationScope.disable() })

test("Payload's installed restore source sets the context marker before collection beforeChange", () => {
  // Installed-source resolution follows publicErrors.test.ts; literal source
  // anchors follow the Payload UI pin in puck/editorCss.test.ts.
  const source = readFileSync(new URL('collections/operations/restoreVersion.js', import.meta.resolve('payload')), 'utf8')
  const marker = source.indexOf('req.context.isRestoringVersion = true;')
  const hooks = source.indexOf('for (const hook of collectionConfig.hooks.beforeChange)')
  expect(marker).toBeGreaterThanOrEqual(0)
  expect(hooks).toBeGreaterThan(marker)
  expect(source.slice(marker, hooks)).toContain('const reqWithValidationLocale = isolateObjectProperty(req, [')
  expect(source.slice(hooks)).toMatch(/data = await hook\(\{\s*collection: collectionConfig,\s*context: req.context,[\s\S]*?req: reqWithValidationLocale\s*\}\)/)
})

function setup(status = 'running', path = '/original', discarded = false, drafts = true) {
  const trace: unknown[] = []
  const options = sampleOptions()
  const findByPath = vi.fn()
  options.pages = { collections: [{ slug: 'pages', pathOf: doc => typeof doc.slug === 'string' ? `/${doc.slug}` : null, findByPath }] }
  const executor = createFakeExecutor()
  const payload = fakePayload({ executor, config: { custom: { xp: options } }, collections: { 'xp-experiments': [{
    id: 2, name: 'Better page', kind: 'page', status,
    arms: [{ key: 'control', kind: 'control', pageTarget: '/original' }, { key: 'variantA', kind: 'variant', pageTarget: '/winner' }, { key: 'variantB', kind: 'variant', pageTarget: '/loser' }],
    decision: status === 'archived' ? { winnerArm: 'variantA', discardedAt: discarded ? '2026-11-03' : null } : undefined,
  }], 'xp-phases': [{ id: 3, experiment: 2, phaseKind: 'test', phase: 1,
    arms: [{ key: 'control', kind: 'control', pageTarget: '/original' }, { key: 'variantA', kind: 'variant', pageTarget: '/winner' }, { key: 'variantB', kind: 'variant', pageTarget: '/loser' }],
  }] } })
  executor.query = async <R>(text: string, params: unknown[] = []) => {
    executor.calls.push({ text, params })
    trace.push({ text, params })
    const rows = text.includes('LEFT JOIN LATERAL') ? payload.documents['xp-experiments']!.map(test => {
      const phase = payload.documents['xp-phases']!.find(p => p.experiment === test.id)
      return { ...test, ...(test.decision as object ?? {}), pageCollection: null, arms: phase?.arms ?? [], phase: 1, placementDocs: null }
    }) : text.includes('ANY($1::text[])') ? payload.documents['xp-experiments']!.filter(test => test.kind === 'block' && ['draft', 'stopped', 'running', 'paused'].includes(String(test.status)) && (params[0] as string[]).includes(String(test.slug))) : text.includes('current_setting') ? [{ timeout: '0' }] : []
    return { rows: rows as R[], rowCount: 1 }
  }
  const published = { id: 1, slug: path.slice(1), ...(drafts ? { _status: 'published' } : {}) }
  const read = vi.fn(async (args?: unknown) => { trace.push({ read: (args as { where: unknown }).where }); return published })
  Object.assign(payload.db, { findOne: read, findVersions: vi.fn(async () => ({ docs: [] })) })
  const req = fakeReq({ payload })
  const collection = { trash: true, slug: 'pages', versions: drafts ? { drafts: {} } : false }
  const remove = () => pageGuardBeforeDelete({ req, collection, id: 1 } as Parameters<CollectionBeforeDeleteHook>[0])
  const begin = async (draft = false, operation: 'update' | 'restoreVersion' = 'update') => {
    const args = { req, draft, collection: { config: collection } }
    pageGuardEnterOperation({ args, operation } as never)
    return pageGuardBeforeOperation({ args, operation } as Parameters<CollectionBeforeOperationHook>[0])
  }
  const end = async (operation: 'update' | 'updateByID' | 'restoreVersion' = 'updateByID') => pageGuardAfterOperation({ req, collection, operation, result: {} } as Parameters<CollectionAfterOperationHook>[0])
  const change = (data: Record<string, unknown>, originalDoc: Record<string, unknown> = placementLocaleContent(req, collection.slug, published, 'all-locales')!) => pageGuardBeforeChange({ req, collection, originalDoc, operation: 'update', data } as unknown as Parameters<CollectionBeforeChangeHook>[0])
  const save = async (data: Record<string, unknown>, draft = false) => {
    await begin(draft)
    try { return await change(data) } finally { await end() }
  }
  return { trace, executor, payload, req, published, read, remove, save, findByPath, collection, begin, end, change }

}

test('on-demand Payload 4 validation takes no placement locks and performs no reads', async () => {
  const f = setup()
  const data = { slug: 'renamed', _status: 'published' }
  const args = { req: f.req, context: f.req.context, collection: f.collection, originalDoc: {}, operation: 'validate' as const, data }
  await expect(pageGuardBeforeChange(args as unknown as Parameters<CollectionBeforeChangeHook>[0])).resolves.toBe(data)
  expect(f.trace).toEqual([])
  expect(f.req.context.xpPlacementRemovals).toBeUndefined()
})

test.each(['outer', 'inner', 'both'])('untangling preserves both placements when %s is running', async running => {
  const f = setup()
  const options = f.payload.config.custom!.xp
  Object.assign(options, { puck: { enabled: true, collections: ['pages'] } })
  const inner = { type: 'ExperimentSlot', props: { id: 'inner', experiment: { id: 4, slug: 'inner' }, control: [], variantA: [] } }
  const outer = { type: 'ExperimentSlot', props: { id: 'outer', experiment: { id: 3, slug: 'outer' }, control: [inner], variantA: [] } }
  Object.assign(f.published, { puckData: { root: { props: {} }, content: [outer] } })
  f.payload.documents['xp-experiments'] = ['outer', 'inner'].map((slug, index) => ({
    id: index + 3, slug, name: slug, kind: 'block', status: running === 'both' || running === slug ? 'running' : 'draft',
  }))
  f.payload.documents['xp-phases'] = []
  f.req.transactionID = (await f.payload.db.beginTransaction())!
  const data = { _status: 'published', puckData: { root: { props: {} }, content: [{ ...outer, props: { ...outer.props, control: [] } }, inner] } }
  await expect(f.save(data)).resolves.toEqual(data)
})

for (const status of ['running', 'paused', 'decided', 'archived'] as const) {
  for (const path of ['/original', '/winner']) {
    describe(`${status} ${path}`, () => {
      test('refuses delete of the published main row', async () => {
        const f = setup(status, path)
        await expect(f.remove()).rejects.toMatchObject({ status: 409, isPublic: true, message: pageGuardCopy('Better page', status, status === 'archived' && path === '/original' ? 'original' : 'winner') })
        expect(f.read).toHaveBeenCalledWith(expect.objectContaining({ collection: 'pages', req: f.req, where: { id: { equals: 1 } } }))
        expect(f.payload.calls).toEqual([]) // guard uses raw reads, no Local API in hooks
        expect(f.findByPath).not.toHaveBeenCalled()
      })
      test('refuses rename on publish', async () => {
        await expect(setup(status, path).save({ slug: 'renamed', _status: 'published' })).rejects.toMatchObject({ status: 409 })
      })
      test('refuses unpublish', async () => {
        await expect(setup(status, path).save({ _status: 'draft' })).rejects.toMatchObject({ status: 409 })
      })
      test('allows draft-only rename and edits keeping the live path', async () => {
        const f = setup(status, path)
        await expect(f.save({ slug: 'renamed', _status: 'draft' }, true)).resolves.toBeDefined()
        expect(f.read).not.toHaveBeenCalled()
        await expect(f.save({ title: 'New title', _status: 'published' })).resolves.toBeDefined()
      })
    })
  }
}
test.each(['draft', 'stopped', 'archived'])('allows %s tests without a standing result', async status => {
  const f = setup(status, '/winner', true)
  await expect(f.remove()).resolves.toBeUndefined()
  await expect(f.save({ slug: 'renamed', _status: 'published' })).resolves.toBeDefined()
  await expect(f.save({ _status: 'draft' })).resolves.toBeDefined()
})
test('unrelated pages and archived losing versions are allowed', async () => {
  await expect(setup('running', '/unrelated').remove()).resolves.toBeUndefined()
  await expect(setup('archived', '/loser').remove()).resolves.toBeUndefined()
  await expect(setup('running', '/loser').remove()).rejects.toMatchObject({ status: 409 })
})
test.each(['/original', '/winner'])('released archived tests allow deleting, renaming and unpublishing %s', async path => {
  const f = setup('archived', path)
  f.payload.documents['xp-experiments']![0]!.decision = { winnerArm: 'variantA', pagesReleasedAt: '2026-11-03T00:00:00Z', pagesReleasedBy: '42' }
  await expect(f.remove()).resolves.toBeUndefined()
  await expect(f.save({ slug: 'renamed', _status: 'published' })).resolves.toBeDefined()
  await expect(f.save({ _status: 'draft' })).resolves.toBeDefined()
  expect(f.payload.calls.some(call => call.args.collection === 'xp-phases')).toBe(false)
})
test('collections without drafts protect path changes', async () => {
  await expect(setup('running', '/original', false, false).save({ slug: 'renamed' })).rejects.toMatchObject({ status: 409 })
})
test('a draft=true publish still changes the main row and is refused', async () => {
  await expect(setup().save({ slug: 'renamed', _status: 'published' }, true)).rejects.toMatchObject({ status: 409 })
})
test('SQL discovery errors propagate without swallowing them', async () => {
  const f = setup()
  f.req.transactionID = f.executor.withSession({ payload: f.payload }).transactionID
  const error = new Error('nested read failed')
  f.executor.query = async () => { delete f.req.transactionID; throw error }
  await expect(f.save({ _status: 'draft' })).rejects.toBe(error)
  expect(f.req.transactionID).toBeUndefined()
})
test('adapter errors propagate', async () => {
  const f = setup(), error = new Error('adapter read failed')
  f.read.mockRejectedValue(error)
  await expect(f.remove()).rejects.toBe(error)
})

test.each(['decided', 'archived'])('protects frozen paths after stopped edits then %s', async status => {
  const f = setup(status, '/winner')
  f.payload.documents['xp-experiments']![0]!.arms = [{ key: 'control', kind: 'control', pageTarget: '/edited-original' }, { key: 'variantA', pageTarget: '/edited-winner' }]
  await expect(f.remove()).rejects.toMatchObject({ status: 409 })
})

test('trash updates are deletes; restoring an already trashed page is allowed', async () => {
  const f = setup()
  await expect(f.save({ deletedAt: '2026-11-03', _status: 'published' })).rejects.toMatchObject({ status: 409 })
  await expect(f.save({ deletedAt: null, _status: 'published' })).resolves.toBeDefined()
  await expect(f.change({ deletedAt: '2026-11-04', _status: 'published' }, { ...f.published, deletedAt: '2026-11-03' })).resolves.toBeDefined()
  f.collection.trash = false
  await expect(f.save({ deletedAt: '2026-11-03', _status: 'published' })).resolves.toBeDefined()
})
test('partial publish compares the latest version merged with data', async () => {
  const f = setup()
  await expect(f.change({ _status: 'published' }, { ...f.published, slug: 'pending-rename' })).rejects.toMatchObject({ status: 409 })
})
test('nested same-collection operations restore the outer draft flag', async () => {
  const f = setup()
  await f.begin(true)
  f.req.context = { ...f.req.context } // createLocalReq's nested-operation copy
  await f.begin(false)
  await expect(f.change({ slug: 'renamed', _status: 'published' })).rejects.toMatchObject({ status: 409 })
  await f.end()
  await expect(f.change({ slug: 'outer-draft', _status: 'draft' })).resolves.toBeDefined()
  await f.end()
})
test('a nested draft by-id update pops its frame before the outer unpublish', async () => {
  const f = setup()
  await f.begin(false, 'update')
  f.req.context = { ...f.req.context }
  await f.begin(true, 'update')
  await expect(f.change({ title: 'Nested draft', _status: 'draft' })).resolves.toBeDefined()
  await f.end('updateByID')
  await expect(f.change({ _status: 'draft' })).rejects.toMatchObject({ status: 409 })
  await f.end('updateByID')
  const stacks = f.req.context.xpPageGuardOperations as Map<string, unknown[]>
  expect(stacks.get('pages') ?? []).toEqual([])
  expect(stacks.has('pages')).toBe(false)
})
test('an earlier draft op and legacy context cannot bypass a publishing restore', async () => {
  const f = setup()
  await f.save({ slug: 'renamed', _status: 'draft' }, true)
  f.req.context.xpPageGuardDrafts = { pages: true }
  await f.begin(false, 'restoreVersion')
  await expect(f.change({ slug: 'renamed', _status: 'draft' })).rejects.toMatchObject({ status: 409 })
  await f.end('restoreVersion')
  await f.begin(true, 'restoreVersion')
  await expect(f.change({ slug: 'renamed', _status: 'published' })).resolves.toBeDefined()
  await f.end('restoreVersion')
  await expect(f.change({ slug: 'renamed', _status: 'draft' })).rejects.toMatchObject({ status: 409 })
})
test('a missing test round is a public typed refusal', async () => {
  const f = setup()
  f.payload.documents['xp-phases'] = []
  await expect(f.save({ _status: 'draft' })).rejects.toMatchObject({ name: 'XpRefusal', code: 'invalid-phase', status: 409, isPublic: true })
})

test('with a transaction the guard takes E then page-path locks and rereads tests (CORE-54, KI-6)', async () => {
  const f = setup('running', '/original')
  const executor = f.executor
  const req = executor.withSession({ payload: f.payload })
  await expect(pageGuardBeforeDelete({ req, collection: f.collection, id: 1 } as Parameters<CollectionBeforeDeleteHook>[0])).rejects.toMatchObject({ status: 409 })
  const lock = executor.calls.find(call => call.text.includes("hashtext('xp:pagepath')"))
  expect(lock?.params).toEqual(['/original'])
})

test('an arm stored with a trailing slash protects the page the runtime routes to it', async () => {
  const f = setup('running', '/original')
  const test = f.payload.documents['xp-experiments']![0]! as unknown as { arms: Array<{ pageTarget?: string }> }
  const phase = f.payload.documents['xp-phases']![0]! as unknown as { arms: Array<{ pageTarget?: string }> }
  for (const arms of [test.arms, phase.arms]) for (const arm of arms) if (arm.pageTarget === '/original') arm.pageTarget = '/original/'
  await expect(f.remove()).rejects.toMatchObject({ status: 409 })
})


function blockSetup(status = 'running', drafts = true, editor: 'puck' | 'blocks' = 'puck') {
  const f = setup(status, '/unrelated', false, drafts)
  const options = f.payload.config.custom.xp as ReturnType<typeof sampleOptions>
  options.puck = { enabled: true, collections: ['pages'] }
  options.blocks = { collections: editor === 'blocks' ? [{ slug: 'pages', field: 'layout' }] : [] }
  const block = editor === 'puck' ? { type: 'ExperimentSlot', props: { experiment: { id: 2, slug: 'hero' }, control: [{}], variantA: [{}] } }
    : { blockType: 'xpExperiment', experiment: 'hero', slots: [] }
  const field = editor === 'puck' ? 'puckData' : 'layout'
  const content = (blocks: unknown[]) => editor === 'puck' ? { content: blocks } : blocks
  Object.assign(f.published, { [field]: content([block]) })
  f.payload.documents.pages = [f.published]
  Object.assign(f.payload.documents['xp-experiments']![0]!, { kind: 'block', slug: 'hero', name: 'Better hero' })
  f.payload.config.collections = [f.collection as unknown as import('payload').SanitizedCollectionConfig]
  f.req.transactionID = f.executor.withSession({ payload: f.payload }).transactionID
  const empty = { [field]: content([]) }
  return { ...f, empty, field, content, block, options }
}
const lastPlacementMessage = '“Better hero” is running and this is the only published place it appears. Stop the test, or keep its block on this page.'
const removePageMessage = '“Better hero” is running and this page is the only published place it appears. Stop the test first.'
const discoveries = (f: ReturnType<typeof blockSetup>) => f.executor.calls.filter(c => c.text.includes('ANY($1::text[])'))
const experimentLocks = (f: ReturnType<typeof blockSetup>) => f.executor.calls.filter(c => c.text.includes("hashtext('xp:experiment')"))

function localizeStatus(f: ReturnType<typeof setup>, fields: import('payload').Field[] = []) {
  Object.assign(f.collection, { versions: { drafts: { localizeStatus: true } }, fields: [
    { name: 'slug', type: 'text', localized: true }, { name: '_status', type: 'select', localized: true, options: ['draft', 'published'] }, ...fields,
  ] })
  Object.assign(f.payload.config, { collections: [f.collection], localization: {
    locales: [{ code: 'en' }, { code: 'fr' }], localeCodes: ['en', 'fr'], defaultLocale: 'en', fallback: false,
  } })
  Object.assign(f.published, { slug: { en: 'original', fr: 'french' }, _status: { en: 'published', fr: 'published' } })
  f.req.locale = 'fr'
}

function publicationWrite(f: ReturnType<typeof setup>, args: { draft?: boolean; publishAllLocales?: boolean; unpublishAllLocales?: boolean; id?: number } = {}, restore = false) {
  const operation = restore ? 'restoreVersion' : 'update'
  const input = { ...args, req: f.req, collection: { config: f.collection } }
  pageGuardEnterOperation({ args: input, operation } as never)
  const result = pageGuardBeforeOperation({ args: input, operation } as never) as { req: typeof f.req }
  const req = result.req
  return {
    before: (data: Record<string, unknown>, originalDoc = placementLocaleContent(req, f.collection.slug, f.published, 'all-locales')) =>
      pageGuardBeforeChange({ req, collection: f.collection, originalDoc, operation: 'update', data } as never),
    after: (doc: Record<string, unknown>) => pageGuardAfterChange({ req, collection: f.collection, operation: 'update', doc } as never),
  }
}

describe.each(['scalar', 'localized'] as const)('%s publication guards', kind => {
  const localized = kind === 'localized'
  test.each([
    ['publish', 'published', false, false],
    ['unpublish', 'draft', false, false],
    ['save draft', 'draft', true, false],
    ['publish all locales', 'published', false, true],
  ] as const)('beforeChange checks the relevant live paths on %s', async (_label, status, draft, publishAllLocales) => {
    const f = setup()
    if (localized) {
      localizeStatus(f)
      // Publish-all and single-locale unpublish both write the latest version's other locales.
      vi.mocked(f.payload.db.findVersions).mockResolvedValue({ docs: [{ version: { ...f.published, slug: { en: 'pending', fr: 'french' } } }] } as never)
    }
    const write = publicationWrite(f, { draft, publishAllLocales })
    const save = write.before({ _status: status, slug: 'renamed' })
    if (draft || localized && !publishAllLocales && status === 'published') await expect(save).resolves.toBeDefined()
    else await expect(save).rejects.toMatchObject({ code: 'locked-placement' })
    if (draft) expect(f.read).not.toHaveBeenCalled()
  })

  test.each([
    ['publish', 'published', false, false, true],
    ['unpublish', 'draft', false, false, false],
    ['save draft', 'draft', true, false, false],
    ['publish all locales', 'published', false, true, true],
  ] as const)('afterChange appends only live placements on %s', async (_label, status, draft, publishAllLocales, appended) => {
    const f = blockSetup('decided')
    if (localized) {
      localizeStatus(f, [{ name: f.field, type: 'json', localized: true }])
      Object.assign(f.published, { _status: { en: 'published', fr: 'draft' }, [f.field]: { en: f.content([f.block]), fr: f.content([]) } })
    }
    const write = publicationWrite(f, { draft, publishAllLocales })
    const data = { _status: status, [f.field]: f.content([f.block]) }
    await write.before(data)
    if (!draft) Object.assign(f.published, localized
      ? { _status: { en: 'published', fr: status }, [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } }
      : data)
    await write.after({ id: f.published.id, _status: status })
    expect(f.executor.calls.some(call => /^UPDATE/.test(call.text) && call.text.includes('"placement_docs"'))).toBe(appended)
  })
})

test.each(['en', 'fr', null])('localized delete protects only published paths, regardless of the requested locale (%s published)', async live => {
  const f = setup()
  localizeStatus(f)
  Object.assign(f.published, { _status: { en: live === 'en' ? 'published' : 'draft', fr: live === 'fr' ? 'published' : 'draft' } })
  if (live === 'en') await expect(f.remove()).rejects.toMatchObject({ code: 'locked-placement' })
  else await expect(f.remove()).resolves.toBeUndefined()
})

test('unpublish all locales and restore protect the live path outside the validation locale', async () => {
  const f = setup('running', '/original')
  localizeStatus(f)
  Object.assign(f.published, { slug: { en: 'english', fr: 'original' } })
  await expect(publicationWrite(f, { unpublishAllLocales: true }).before({ _status: 'draft' })).rejects.toMatchObject({ code: 'locked-placement' })
  vi.mocked(f.payload.db.findVersions).mockResolvedValue({ docs: [{ version: {
    slug: { en: 'english', fr: 'old-french' }, _status: { en: 'published', fr: 'draft' },
  } }] } as never)
  f.req.locale = 'en'
  await expect(publicationWrite(f, { id: 42 }, true).before({ slug: 'english', _status: 'published' })).rejects.toMatchObject({ code: 'locked-placement' })
  await expect(publicationWrite(f, { id: 42, draft: true }, true).before({ slug: 'english', _status: 'published' })).resolves.toBeDefined()
})

test('unpublish all protects the request locale even if it is outside the available list', async () => {
  const f = setup('running', '/french')
  localizeStatus(f)
  Object.assign(f.payload.config.localization, { filterAvailableLocales: () => [{ code: 'en' }] })
  await expect(publicationWrite(f, { unpublishAllLocales: true }).before({ _status: 'draft' })).rejects.toMatchObject({ code: 'locked-placement' })
})

test('a draft locale cannot keep the last published placement alive', async () => {
  const f = blockSetup()
  localizeStatus(f, [{ name: f.field, type: 'json', localized: true }])
  Object.assign(f.published, { _status: { en: 'draft', fr: 'published' }, [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } })
  await expect(publicationWrite(f).before({ _status: 'draft' })).rejects.toMatchObject({ message: removePageMessage })
  await expect(f.remove()).rejects.toMatchObject({ message: removePageMessage })
})

test('an English page test and a French block test are checked in their own locales', async () => {
  const f = blockSetup('running')
  localizeStatus(f, [{ name: f.field, type: 'json', localized: true }])
  Object.assign(f.published, { [f.field]: { en: f.content([]), fr: f.content([]) } })
  f.payload.documents['xp-experiments']!.push({ id: 8, slug: 'page', kind: 'page', name: 'Page', status: 'running' })
  f.payload.documents['xp-phases']!.push({ id: 9, experiment: 8, arms: [{ kind: 'control', pageTarget: '/original' }] })
  const data = { _status: 'published', [f.field]: f.content([f.block]) }
  await expect(publicationWrite(f, { publishAllLocales: true }).before(data)).resolves.toBeDefined()
  f.req.locale = 'en'
  await expect(publicationWrite(f).before(data)).rejects.toMatchObject({ code: 'interacting-tests' })
})

test.each([false, true])('empty localized blocks use the stored fallback semantics (blocksAsJSON=%s)', async blocksAsJSON => {
  const f = blockSetup('running', true, 'blocks')
  localizeStatus(f, [{ name: 'layout', type: 'blocks', localized: true, blocks: [] }])
  Object.assign(f.payload.db, { blocksAsJSON })
  if (f.payload.config.localization) f.payload.config.localization.fallback = true
  Object.assign(f.published, { layout: { en: f.content([f.block]), fr: [{ blockType: 'text' }] } })
  f.payload.documents['xp-experiments']!.push({ id: 8, slug: 'page', kind: 'page', name: 'Page', status: 'running' })
  f.payload.documents['xp-phases']!.push({ id: 9, experiment: 8, arms: [{ kind: 'control', pageTarget: '/french' }] })
  const save = publicationWrite(f).before({ _status: 'published', layout: [] })
  if (blocksAsJSON) await expect(save).resolves.toBeDefined()
  else await expect(save).rejects.toMatchObject({ code: 'interacting-tests' })
})

test('a draft duplicate still guards published translations inherited from its source', async () => {
  const f = blockSetup('running')
  localizeStatus(f, [{ name: f.field, type: 'json', localized: true }])
  f.req.locale = 'en'
  Object.assign(f.published, { slug: { en: 'english', fr: 'original' }, [f.field]: { en: f.content([]), fr: f.content([f.block]) } })
  f.payload.documents['xp-experiments']!.push({ id: 8, slug: 'page', kind: 'page', name: 'Page', status: 'running' })
  f.payload.documents['xp-phases']!.push({ id: 9, experiment: 8, arms: [{ kind: 'control', pageTarget: '/original' }] })
  const args = { req: f.req, collection: { config: f.collection }, draft: true, duplicateFromID: f.published.id }
  pageGuardEnterOperation({ args, operation: 'create' } as never)
  const { req } = pageGuardBeforeOperation({ args, operation: 'create' } as never) as { req: typeof f.req }
  await expect(pageGuardBeforeChange({ req, collection: f.collection, operation: 'create', data: { _status: 'draft' } } as never))
    .rejects.toMatchObject({ code: 'interacting-tests' })
})

test('a live unpublish and republish update only the locale’s removal claim', async () => {
  const f = blockSetup()
  localizeStatus(f, [{ name: f.field, type: 'json', localized: true }])
  Object.assign(f.published, { [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } })
  const key = placementDocumentKey('pages', f.published.id, { locale: 'fr', fallbackLocale: false })
  const unpublish = publicationWrite(f)
  await unpublish.before({ _status: 'draft' })
  Object.assign(f.published, { _status: { en: 'published', fr: 'draft' } })
  await unpublish.after({ id: f.published.id, _status: 'draft' })
  expect(f.req.context.xpPlacementRemovals).toMatchObject({ tests: new Map([['2', new Set([key])]]), absent: new Set([`2:${key}`]) })
  const publish = publicationWrite(f)
  await publish.before({ _status: 'published' })
  Object.assign(f.published, { _status: { en: 'published', fr: 'published' } })
  await publish.after({ id: f.published.id, _status: 'published' })
  expect(f.req.context.xpPlacementRemovals).toMatchObject({ tests: new Map([['2', new Set()]]), absent: new Set() })
})

test.each(['puck', 'blocks'] as const)('%s publish refuses removing the only running published placement', async editor => {
  const f = blockSetup('running', true, editor)
  await expect(f.save({ ...f.empty, _status: 'published' })).rejects.toMatchObject({
    code: 'locked-placement', status: 409, isPublic: true, message: lastPlacementMessage,
  })
  expect(discoveries(f)).toHaveLength(0)
  expect(f.payload.calls).toHaveLength(1) // published only, collection registered under both editors once
  expect(f.payload.calls[0]!.args).toMatchObject({ overrideAccess: true, req: f.req, draft: false })
  expect(experimentLocks(f).map(c => c.params)).toEqual([['2']])
})
test.each(['draft', 'stopped', 'decided', 'archived'])('removing a %s block preserves baseline locks and never scans placements', async status => {
  const f = blockSetup(status)
  await expect(f.save({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
  expect(discoveries(f)).toHaveLength(0)
  expect(experimentLocks(f).map(c => c.params)).toEqual([['2']]) // existing audit lock at 890e25a
  expect(f.executor.calls.filter(c => c.text.includes('LEFT JOIN LATERAL'))).toHaveLength(2)
  expect(f.payload.calls).toEqual([])
})
test.each(['empty page', 'keeps block', 'keeps another occurrence'])('%s publish adds zero discovery queries or find calls', async operation => {
  const f = blockSetup()
  if (operation === 'empty page') Object.assign(f.published, f.empty)
  if (operation === 'keeps another occurrence') Object.assign(f.published, { [f.field]: f.content([f.block, f.block]) })
  await expect(f.save({ ...(operation === 'keeps another occurrence' ? { [f.field]: f.content([f.block]) } : {}), _status: 'published' })).resolves.toBeDefined()
  expect(discoveries(f)).toEqual([])
  expect(f.payload.calls).toEqual([])
})
test.each(['published', 'draft'])('another %s placement counts only if published', async _status => {
  const f = blockSetup()
  f.payload.documents.pages!.push({ ...f.published, id: 9, _status })
  const save = f.save({ ...f.empty, _status: 'published' })
  if (_status === 'published') await expect(save).resolves.toBeDefined()
  else await expect(save).rejects.toMatchObject({ message: lastPlacementMessage })
})
test('another registered collection counts and search stops at its first hit', async () => {
  const f = blockSetup()
  f.options.puck!.collections.push('templates', 'unused')
  f.payload.documents.templates = [{ ...f.published, id: 10 }]
  await expect(f.save({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
  expect(f.payload.calls.map(c => c.args.collection)).toEqual(['pages', 'templates'])
})
test.each(['draft save', 'autosave', 'draft restore'])('%s of any page preserves the pre-existing draft-only calls', async operation => {
  const f = blockSetup()
  await f.begin(true, operation === 'draft restore' ? 'restoreVersion' : 'update')
  await expect(f.change({ ...f.empty, _status: operation === 'draft restore' ? 'published' : 'draft' })).resolves.toBeDefined()
  expect(f.trace).toEqual([])
})
test.each(['unpublish', 'trash', 'delete'])('%s refuses the last published placement and permits another published placement', async operation => {
  const f = blockSetup()
  const write = () => operation === 'delete' ? f.remove() : f.save(operation === 'trash' ? { deletedAt: '2026-11-12' } : { _status: 'draft' })
  await expect(write()).rejects.toMatchObject({ message: removePageMessage })
  f.payload.documents.pages!.push({ ...f.published, id: 9 })
  if (operation === 'delete') await expect(write()).resolves.toBeUndefined()
  else await expect(write()).resolves.toBeDefined()
})
test.each(['publish restore', 'draft=true publish', 'no drafts save'])('%s cannot drop the last published block', async operation => {
  const f = blockSetup('running', operation !== 'no drafts save')
  const result = operation === 'publish restore' ? f.begin(false, 'restoreVersion').then(() => f.change({ ...f.empty, _status: 'published' }))
    : f.save({ ...f.empty, ...(operation === 'no drafts save' ? {} : { _status: 'published' }) }, operation === 'draft=true publish')
  await expect(result).rejects.toMatchObject({ message: lastPlacementMessage })
})
test('changing the binding protects the old running test', async () => {
  const f = blockSetup()
  await expect(f.save({ puckData: f.content([{ ...f.block, props: { experiment: { id: 8, slug: 'other' } } }]), _status: 'published' })).rejects.toMatchObject({ message: lastPlacementMessage })
})
test('delete of an unpublished document is allowed, even without a page registration', async () => {
  const f = blockSetup()
  f.options.pages = undefined
  f.read.mockResolvedValue({ ...f.published, _status: 'draft' } as typeof f.published)
  Object.assign(f.payload.db, { findVersions: vi.fn(async () => ({ docs: [] })) })
  await expect(f.remove()).resolves.toBeUndefined()
  expect(discoveries(f)).toEqual([])
  expect(f.payload.calls).toEqual([])
})
test('without a transaction the earlier live publish guard and the new last-removal guard both fail closed', async () => {
  const f = blockSetup()
  delete f.req.transactionID
  await expect(f.save({ _status: 'published' })).rejects.toMatchObject({ name: 'XpNoTransactionError' })
  expect(discoveries(f)).toEqual([])
  expect(f.payload.calls).toEqual([])
  await expect(f.save({ ...f.empty, _status: 'published' })).rejects.toMatchObject({ name: 'XpNoTransactionError' })
  await expect(f.remove()).rejects.toMatchObject({ name: 'XpNoTransactionError' })
})
test.each(['create', 'duplicate'])('%s is never refused by the removal rule', async () => {
  const f = blockSetup()
  await expect(pageGuardBeforeChange({ req: f.req, context: f.req.context, collection: f.collection, operation: 'create', data: f.published } as unknown as Parameters<CollectionBeforeChangeHook>[0])).resolves.toBeDefined()
  expect(discoveries(f)).toEqual([])
  expect(f.payload.calls).toEqual([])
})
test('search finds a published placement past the first hundred rows', async () => {
  const f = blockSetup()
  f.payload.documents.pages = [...Array.from({ length: 101 }, (_, i) => ({ id: i + 10, _status: 'published', ...f.empty })), { ...f.published, id: 999 }]
  await expect(f.save({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
  expect(f.payload.calls.map(c => c.args.page)).toEqual([1, 2])
})
async function beginBulk(f: ReturnType<typeof blockSetup>, docs: Array<typeof f.published>, operation: 'delete' | 'update') {
  const where = { id: { in: docs.map(doc => doc.id) } }
  const find = vi.fn(async () => ({ docs }))
  Object.assign(f.payload.db, { find })
  const args = { req: f.req, collection: { config: f.collection }, where, data: { ...f.empty, _status: 'published' } }
  pageGuardEnterOperation({ args, operation } as never)
  const result = await pageGuardBeforeOperation({ args, operation } as never) as unknown as typeof args
  const req = result.req
  // The real adapter selection, after access/limit filtering, precedes hooks.
  await req.payload.db.find({ req, collection: 'pages', where: { and: [cloneWhere(result.where)] } } as never)
  expect(find).toHaveBeenCalledOnce()
  return req
}

test.each(['delete', 'update'] as const)('bulk %s has deterministic decisions in both orders, with two or three pages, and permits one of two', async operation => {
  for (const count of [2, 3]) for (const reversed of [false, true]) {
    const f = blockSetup()
    const docs = [f.published, ...Array.from({ length: count - 1 }, (_, i) => ({ ...f.published, id: i + 9 }))]
    f.payload.documents.pages = docs
    f.read.mockImplementation(async args => docs.find(doc => doc.id === (args as { where: { id: { equals: number } } }).where.id.equals)!)
    const req = await beginBulk(f, docs, operation)
    const remove = (doc: typeof f.published) => operation === 'delete'
      ? pageGuardBeforeDelete({ req, collection: f.collection, id: doc.id } as never)
      : pageGuardBeforeChange({ req, collection: f.collection, originalDoc: doc, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)
    // Fully finish each refusal before starting the next: no scheduling assumption.
    for (const doc of reversed ? [...docs].reverse() : docs) await expect(remove(doc)).rejects.toMatchObject({ code: 'locked-placement', message: bulkBlockRemovalCopy('Better hero') })
    await pageGuardAfterOperation({ req, collection: f.collection, operation, result: { docs: [], errors: docs.map(doc => ({ id: doc.id, message: bulkBlockRemovalCopy('Better hero') })) } } as never)
    const single = await beginBulk(f, [docs[0]!], operation)
    if (operation === 'delete') await expect(pageGuardBeforeDelete({ req: single, collection: f.collection, id: 1 } as never)).resolves.toBeUndefined()
    else await expect(pageGuardBeforeChange({ req: single, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)).resolves.toBeDefined()
  }
})

test('placement read errors propagate without continuing after a nested transaction failure', async () => {
  const f = blockSetup(), cause = new Error('placement read failed')
  f.payload.find = vi.fn(async () => { delete f.req.transactionID; throw cause })
  await expect(f.save({ ...f.empty, _status: 'published' })).rejects.toBe(cause)
})

test.each(['delete', 'trash', 'publish'])('an already trashed row is not a published placement during %s', async operation => {
  const f = blockSetup()
  Object.assign(f.published, { deletedAt: '2026-11-10' })
  const write = operation === 'delete' ? f.remove() : f.save(operation === 'trash' ? { deletedAt: '2026-11-12' } : { ...f.empty, _status: 'published' })
  if (operation === 'delete') await expect(write).resolves.toBeUndefined()
  else await expect(write).resolves.toBeDefined()
  expect(discoveries(f)).toEqual([])
  expect(f.payload.calls).toEqual([])
})
test('trashing a never-published draft adds no removal lookup, lock or scan', async () => {
  const f = blockSetup()
  Object.assign(f.published, { _status: 'draft' })
  Object.assign(f.payload.db, { findVersions: vi.fn(async () => ({ docs: [] })) })
  await expect(f.save({ deletedAt: '2026-11-12' })).resolves.toBeDefined()
  expect(discoveries(f)).toEqual([])
  expect(experimentLocks(f).map(c => c.params)).toEqual([['2']]) // baseline audit superset includes incoming tags
  expect(f.payload.calls).toEqual([])
})
test.each(['no block', 'archived', 'decided'])('delete outside page registration stops after discovery for %s', async state => {
  const f = blockSetup(state === 'no block' ? 'running' : state)
  f.options.pages = undefined
  if (state === 'no block') Object.assign(f.published, f.empty)
  await expect(f.remove()).resolves.toBeUndefined()
  expect(f.read).toHaveBeenCalledTimes(1)
  expect(discoveries(f)).toHaveLength(state === 'no block' ? 0 : 1)
  expect(f.executor.calls.filter(c => !c.text.includes('ANY($1::text[])'))).toEqual([])
  expect(f.payload.calls).toEqual([])
})
test.each(['draft', 'stopped'])('removal rechecks a %s test after waiting for Start on E', async status => {
  const f = blockSetup(status)
  f.options.pages = undefined // no pre-existing page locks: serialization is still required
  const query = f.executor.query.bind(f.executor)
  f.executor.query = async <R>(text: string, params: unknown[] = []) => {
    if (text.includes("hashtext('xp:experiment')")) {
      // Mock Start owning E when removal arrives, then committing running before
      // the waiting removal gets E. The discovery result must not decide refusal.
      f.payload.documents['xp-experiments']![0]!.status = 'running'
    }
    return query<R>(text, params)
  }
  await expect(f.save({ ...f.empty, _status: 'published' })).rejects.toMatchObject({ message: lastPlacementMessage })
  expect(experimentLocks(f).map(c => c.params)).toEqual([['2']])
  expect(f.executor.calls.filter(c => c.text.includes('LEFT JOIN LATERAL'))).toHaveLength(2)
  expect(f.payload.calls).toHaveLength(1)
})


test('republishing a removed binding clears its claim before another placement is removed in the same transaction', async () => {
  const f = blockSetup()
  const other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  await f.save({ ...f.empty, _status: 'published' })
  Object.assign(f.published, f.empty) // first host write
  await pageGuardAfterChange({ req: f.req, collection: f.collection, doc: f.published } as never)
  await f.save({ [f.field]: f.content([f.block]), _status: 'published' })
  Object.assign(f.published, { [f.field]: f.content([f.block]) }) // re-publish host write
  await pageGuardAfterChange({ req: f.req, collection: f.collection, doc: f.published } as never)
  f.read.mockResolvedValue(other)
  await expect(f.change({ ...f.empty, _status: 'published' }, other)).resolves.toBeDefined()
})


test('delete outside page registration locks only removal candidates and never performs broad discovery', async () => {
  const f = blockSetup()
  f.options.pages = undefined
  f.payload.documents['xp-experiments']!.push({ id: 99, slug: 'irrelevant', kind: 'block', status: 'decided' })
  Object.assign(f.published, { unrelatedTag: { experiment: '99', arm: 'control' } })
  f.payload.documents.pages!.push({ ...f.published, id: 9 })
  await expect(f.remove()).resolves.toBeUndefined()
  expect(f.read).toHaveBeenCalledTimes(1)
  expect(discoveries(f)).toHaveLength(2) // discovery and authoritative under-E status recheck
  expect(f.executor.calls.some(c => c.text.includes('LEFT JOIN LATERAL'))).toBe(false)
  expect(experimentLocks(f).map(c => c.params)).toEqual([['2']])
  expect(f.payload.calls).toHaveLength(1)
})


function countRemovalIO(f: ReturnType<typeof blockSetup>) {
  let active = 0, calls = 0
  // Observe the entire removal entry, including change detection/discovery, and
  // its under-lock check. Earlier guard IO is outside these entry calls.
  for (const name of ['prepare', 'check'] as const) {
    const fn = blockRemovalRule[name]
    const original = vi.isMockFunction(fn) ? fn.getMockImplementation()! : fn
    vi.spyOn(blockRemovalRule, name).mockImplementation((async (...args: never[]) => {
      active++
      try { return await (original as (...args: never[]) => Promise<unknown>)(...args) }
      finally { active-- }
    }) as never)
  }
  const wrap = (object: object) => {
    for (const key of Object.keys(object)) if (typeof (object as Record<string, unknown>)[key] === 'function') {
      const target = object as Record<string, (...args: unknown[]) => unknown>
      const fn = target[key]!
      const original = vi.isMockFunction(fn) ? fn.getMockImplementation()! : fn
      vi.spyOn(target, key).mockImplementation(function (...args: unknown[]) {
        if (active) calls++
        return original.apply(object, args)
      })
    }
  }
  wrap(f.payload) // find, findByID and every other Local API entry
  wrap(f.payload.db) // every adapter method
  wrap(f.payload.db.drizzle!) // pooled raw execute
  for (const session of Object.values(f.payload.db.sessions!)) wrap(session.db as object) // transaction raw execute
  const lock = locks.lockPlacementScope
  vi.spyOn(locks, 'lockPlacementScope').mockImplementation((...args) => {
    if (active) calls++
    return lock(...args)
  })
  return () => calls
}

test.each(['draft save', 'autosave', 'create', 'duplicate', 'publish keeping block'])('%s performs exactly zero removal-rule DB, raw execute or lock calls', async operation => {
  const discover = vi.spyOn(blockRemovalRule, 'discover')
  const check = vi.spyOn(blockRemovalRule, 'check')
  const claim = vi.spyOn(blockRemovalRule, 'claim')
  const search = vi.spyOn(placements, 'hasOtherPublishedBlockPlacement')
  const f = blockSetup(), count = countRemovalIO(f)
  if (operation === 'create' || operation === 'duplicate') {
    await pageGuardBeforeChange({ req: f.req, collection: f.collection, operation: 'create', data: f.published } as never)
  } else await f.save({ _status: operation === 'publish keeping block' ? 'published' : 'draft' }, operation !== 'publish keeping block')
  expect(count()).toBe(0)
  expect(discover).not.toHaveBeenCalled()
  expect(check).not.toHaveBeenCalled()
  expect(claim).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
  expect(blockRemovalRule.prepare).toHaveBeenCalledOnce()
})

test('negative control: the same IO counter sees the running block removal search', async () => {
  const f = blockSetup(), count = countRemovalIO(f)
  await expect(f.save({ ...f.empty, _status: 'published' })).rejects.toMatchObject({ code: 'locked-placement' })
  expect(count()).toBeGreaterThan(0)
  expect(f.payload.find).toHaveBeenCalledOnce()
})

test.each(['draft', 'stopped', 'running', 'paused'])('without transactions %s removal preserves its earlier refusals only', async status => {
  for (const registered of [true, false]) for (const operation of ['publish', 'unpublish', 'trash', 'delete']) {
    const f = blockSetup(status)
    if (!registered) f.options.pages = undefined
    delete f.req.transactionID
    const work = operation === 'delete' ? f.remove() : f.save(operation === 'publish' ? { ...f.empty, _status: 'published' }
      : operation === 'unpublish' ? { _status: 'draft' } : { ...f.empty, deletedAt: '2026-11-12' })
    if (status === 'running' || status === 'paused') await expect(work).rejects.toMatchObject({ name: 'XpNoTransactionError', message: 'Save this page with transactions on.' })
    else if (operation === 'delete') await expect(work).resolves.toBeUndefined()
    else await expect(work).resolves.toBeDefined()
  }
})

test('without transactions a running removal with another published placement is allowed', async () => {
  const f = blockSetup()
  delete f.req.transactionID
  f.payload.documents.pages!.push({ ...f.published, id: 9 })
  await expect(f.save({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
  await expect(f.remove()).resolves.toBeUndefined()
})

test('a non-draft restore of a draft version unpublishes the main row and protects its last placement', async () => {
  const f = blockSetup()
  await f.begin(false, 'restoreVersion')
  await expect(f.change({ ...f.empty, _status: 'draft' })).rejects.toMatchObject({ message: removePageMessage })
})

test('an earlier path refusal makes no removal claim; a sibling can still use the published row', async () => {
  const f = blockSetup()
  const other = { ...f.published, id: 9, slug: 'other' }
  f.payload.documents.pages!.push(other)
  f.payload.documents['xp-experiments']!.push({ id: 8, name: 'Page test', kind: 'page', status: 'running' })
  f.payload.documents['xp-phases']!.push({ id: 99, experiment: 8, arms: [{ key: 'control', pageTarget: '/unrelated' }] })
  const claim = vi.spyOn(blockRemovalRule, 'claim')
  await expect(f.save({ ...f.empty, _status: 'draft' })).rejects.toMatchObject({ message: expect.stringContaining('Page test') })
  expect(claim).not.toHaveBeenCalled()
  f.read.mockResolvedValue(other)
  await expect(f.change({ ...f.empty, _status: 'published' }, other)).resolves.toBeDefined()
})

test('a failed bulk page uses the conservative sentence; changing pages one at a time works correctly', async () => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  const req = await beginBulk(f, [f.published, other], 'update')
  f.read.mockResolvedValue(other)
  // A failed in a host hook before this rule. B must still exclude A.
  await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: other, operation: 'update', data: { ...f.empty, _status: 'published' } } as never))
    .rejects.toMatchObject({ message: bulkBlockRemovalCopy('Better hero') })
  const result = { docs: [], errors: [{ id: 1, message: 'Host validation failed.' }, { id: 9, message: bulkBlockRemovalCopy('Better hero') }] }
  await pageGuardAfterOperation({ req, collection: f.collection, operation: 'update', result } as never)
  expect(result.errors[1]!.message).toBe(pendingBlockRemovalCopy('Better hero'))
  await expect(f.change({ ...f.empty, _status: 'published' }, other)).resolves.toBeDefined()
  Object.assign(other, f.empty)
  await pageGuardAfterChange({ req: f.req, collection: f.collection, doc: other } as never)
  f.read.mockResolvedValue(f.published)
  await expect(f.change({ ...f.empty, _status: 'published' })).rejects.toMatchObject({ message: lastPlacementMessage })
})

test('a failed placement scan releases its claim before a sibling retries', async () => {
  const f = blockSetup()
  f.payload.documents.pages!.push({ ...f.published, id: 9 })
  const find = f.payload.find.bind(f.payload)
  f.payload.find = vi.fn().mockRejectedValueOnce(new Error('scan failed')).mockImplementation(find)
  await expect(f.save({ ...f.empty, _status: 'published' })).rejects.toThrow('scan failed')
  const claims = f.req.context.xpPlacementRemovals as { tests: Map<string, Set<string>> }
  expect([...claims.tests.values()].flatMap(documents => [...documents])).toEqual([])
  await expect(f.save({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
})


test.each(['puck', 'blocks'] as const)('localized %s removal protects the last copy across languages, including fallback', async editor => {
  for (const locale of ['en', 'fr']) for (const fallback of ['null', 'fr']) {
    const f = blockSetup('running', true, editor)
    Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }], fallback: true } })
    f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
    f.req.locale = locale
    f.req.fallbackLocale = fallback
    Object.assign(f.published, { [f.field]: { en: null, fr: f.content([f.block]) } })
    const work = f.save({ ...f.empty, _status: 'published' })
    if (locale === 'fr') await expect(work).rejects.toMatchObject({ message: lastPlacementMessage })
    else await expect(work).resolves.toBeDefined()
    expect(discoveries(f)).toEqual([])
  }
})


test.each(['delete', 'trash', 'unpublish'])('localized %s through the default language still protects the only French placement', async operation => {
  const f = blockSetup()
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }], fallback: true } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
  f.req.locale = 'en'
  f.req.fallbackLocale = 'null'
  Object.assign(f.published, { [f.field]: { en: f.content([]), fr: f.content([f.block]) } })
  const work = operation === 'delete' ? f.remove() : f.save(operation === 'trash' ? { deletedAt: '2026-11-12' } : { _status: 'draft' })
  await expect(work).rejects.toMatchObject({ code: 'locked-placement', message: removePageMessage })
})

test('publishing a retained English binding does not clear the French removal claim', async () => {
  const f = blockSetup()
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }], fallback: true } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
  f.req.locale = 'fr'; f.req.fallbackLocale = 'null'
  Object.assign(f.published, { [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } })
  f.payload.documents.pages!.push({ ...f.published, id: 9, [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } })
  await f.save({ ...f.empty, _status: 'published' })
  Object.assign(f.published, { [f.field]: { en: f.content([f.block]), fr: f.content([]) } })
  await pageGuardAfterChange({ req: f.req, collection: f.collection, doc: f.published } as never)
  const claims = f.req.context.xpPlacementRemovals as { tests: Map<string, Set<string>> }
  expect([...claims.tests.get('2')!].map(key => JSON.parse(key)[2].locale)).toEqual(['fr'])
})


test('an English placement elsewhere allows removing content that French inherits by default', async () => {
  const f = blockSetup()
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }], fallback: true } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
  f.req.locale = 'en'; f.req.fallbackLocale = 'null'
  Object.assign(f.published, { [f.field]: { en: f.content([f.block]), fr: null } })
  const other = { ...f.published, id: 9, [f.field]: { en: f.content([f.block]), fr: f.content([]) } }
  f.payload.documents.pages!.push(other)
  await expect(f.save({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
  expect(f.payload.calls).toHaveLength(1)
  expect(f.payload.calls[0]!.args.locale).toBe('all')
  expect(f.req.locale).toBe('en')
})

test('same-transaction whole-row removals with different fallback policies see each other', async () => {
  const f = blockSetup()
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }], fallback: true } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
  f.req.locale = 'en'; f.req.fallbackLocale = 'null'
  Object.assign(f.published, { [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } })
  const other = { ...f.published, id: 9 }
  await f.begin()
  f.read.mockImplementation(async args => (args as { where: { id: { equals: number } } }).where.id.equals === 9 ? other : f.published)
  f.payload.find = vi.fn(async (args: Parameters<typeof f.payload.find>[0]) => ({ docs: [f.published, other], hasNextPage: false }) as never)
  const req = { ...f.req, context: { ...f.req.context }, fallbackLocale: 'en' }
  const results = await Promise.allSettled([f.remove(), pageGuardBeforeDelete({ req, collection: f.collection, id: 9 } as never)])
  expect(results.every(result => result.status === 'rejected')).toBe(true)
  for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ message: pendingBlockRemovalCopy('Better hero') })
})


test('a retained language cannot clear another language removal before that write reaches afterChange', async () => {
  const f = blockSetup()
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }], fallback: true } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
  Object.assign(f.published, { [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } })
  f.payload.find = vi.fn(async () => ({ docs: [{ ...f.published, id: 9, [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } }], hasNextPage: false }) as never)
  f.req.locale = 'en'
  await f.save({ ...f.empty, _status: 'published' }) // pending en removal, before its main-row write
  const frenchReq = { ...f.req, context: { ...f.req.context }, locale: 'fr' }
  await pageGuardBeforeChange({ req: frenchReq, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)
  Object.assign(f.published, { [f.field]: { en: f.content([f.block]), fr: f.content([]) } })
  await pageGuardAfterChange({ req: frenchReq, collection: f.collection, doc: f.published } as never)
  const claims = f.req.context.xpPlacementRemovals as { tests: Map<string, Set<string>> }
  expect([...claims.tests.get('2')!].map(key => JSON.parse(key)[2].locale).sort()).toEqual(['en', 'fr'])
})


test.each(['puck', 'blocks'] as const)('localized %s removal can keep another language on the same page', async editor => {
  const f = blockSetup('running', true, editor)
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }], fallback: true } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
  f.req.locale = 'fr'
  Object.assign(f.published, { [f.field]: { en: f.content([f.block]), fr: f.content([f.block]) } })
  await expect(f.save({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
  expect(f.payload.calls).toHaveLength(1)
  expect(f.req.locale).toBe('fr')
})

test('localization on a nonlocalized collection behaves like localization off', async () => {
  for (const enabled of [false, true]) {
    const f = blockSetup()
    if (enabled) Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], fallback: true } })
    f.req.locale = 'fr'
    f.payload.documents.pages!.push({ ...f.published, id: 9 })
    await expect(f.save({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
    expect(f.payload.calls).toHaveLength(1)
    f.payload.documents.pages!.pop()
    await expect(f.save({ ...f.empty, _status: 'published' })).rejects.toMatchObject({ message: lastPlacementMessage })
    expect(f.payload.calls).toHaveLength(2)
  }
})


test.each(['find', 'queryDrafts'] as const)('bulk selection observes only the actual access-filtered %s result, including its limit', async method => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  const where = { id: { in: [1, 9] } }
  const read = vi.fn(async () => ({ docs: [f.published] })) // access or limit leaves B outside the change
  Object.assign(f.payload.db, { [method]: read })
  const args = { req: f.req, collection: { config: f.collection }, where, data: { ...f.empty, _status: 'published' }, limit: 1 }
  pageGuardEnterOperation({ args, operation: 'update' } as never)
  const result = await pageGuardBeforeOperation({ args, operation: 'update' } as never) as unknown as typeof args
  const req = result.req
  const selected = cloneWhere(result.where)
  const selectedWhere = method === 'find' ? { and: [selected, { id: { equals: 1 } }] }
    : { and: [{ parent: selected.id }, { parent: { equals: 1 } }] }
  await (req.payload.db[method] as (args: unknown) => Promise<unknown>)({ req, collection: 'pages', where: selectedWhere, limit: 1, pagination: false })
  await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)).resolves.toBeDefined()
  expect(read).toHaveBeenCalledOnce()
})

test('draft=true bulk publishing still excludes all pages that remove the block', async () => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  const where = { id: { in: [1, 9] } }
  Object.assign(f.payload.db, { find: vi.fn(async () => ({ docs: [f.published, other] })) })
  const args = { req: f.req, draft: true, collection: { config: f.collection }, where, data: { ...f.empty, _status: 'published' } }
  pageGuardEnterOperation({ args, operation: 'update' } as never)
  const result = await pageGuardBeforeOperation({ args, operation: 'update' } as never) as unknown as typeof args
  const req = result.req
  await req.payload.db.find({ req, collection: 'pages', where: { and: [cloneWhere(result.where)] } } as never)
  for (const doc of [f.published, other]) {
    f.read.mockResolvedValue(doc)
    await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: doc, operation: 'update', data: args.data } as never))
      .rejects.toMatchObject({ message: bulkBlockRemovalCopy('Better hero') })
  }
})


test.each(['update', 'delete'] as const)('bulk %s scope survives a concurrent sibling nested same-collection draft save', async operation => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  f.read.mockImplementation(async args => (args as { where: { id: { equals: number } } }).where.id.equals === 9 ? other : f.published)
  const req = await beginBulk(f, [f.published, other], operation)
  let ready!: () => void, finish!: () => void
  const waiting = new Promise<void>(resolve => { ready = resolve })
  const held = new Promise<void>(resolve => { finish = resolve })
  const nested = (async () => {
    await Promise.resolve() // Payload awaits initTransaction before beforeOperation.
    const args = { req, draft: true, collection: { config: f.collection } }
    pageGuardEnterOperation({ args, operation: 'update' } as never)
    const nested = await pageGuardBeforeOperation({ args, operation: 'update' } as never) as typeof args
    ready()
    await held
    await expect(pageGuardBeforeChange({ req: nested.req, collection: f.collection, originalDoc: f.published, operation: 'update', data: { _status: 'draft' } } as never)).resolves.toBeDefined()
    await pageGuardAfterOperation({ req: nested.req, collection: f.collection, operation: 'updateByID', result: {} } as never)
  })()
  await waiting
  try {
    // B reaches our guard while A's nested frame is still on the shared stack.
    for (const doc of [other, f.published]) {
      const work = operation === 'delete' ? pageGuardBeforeDelete({ req, collection: f.collection, id: doc.id } as never)
        : pageGuardBeforeChange({ req, collection: f.collection, originalDoc: doc, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)
      await expect(work).rejects.toMatchObject({ message: bulkBlockRemovalCopy('Better hero') })
    }
    const forwarded = new Proxy(req, {}) // per-upload proxy also retains scope
    await expect(pageGuardBeforeChange({ req: forwarded, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'published' } } as never))
      .rejects.toMatchObject({ message: bulkBlockRemovalCopy('Better hero') })
  } finally { finish(); await nested }
})

test('an empty bulk filter does not capture a different empty query from an access hook', async () => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  const where = {}
  const find = vi.fn().mockResolvedValueOnce({ docs: [f.published, other] }).mockResolvedValueOnce({ docs: [f.published] })
  Object.assign(f.payload.db, { find })
  const args = { req: f.req, collection: { config: f.collection }, where, data: { ...f.empty, _status: 'published' }, limit: 1 }
  pageGuardEnterOperation({ args, operation: 'update' } as never)
  const result = await pageGuardBeforeOperation({ args, operation: 'update' } as never) as unknown as typeof args
  const req = result.req
  await req.payload.db.find({ req, collection: 'pages', where: { and: [{}] } } as never) // unrelated access read
  await req.payload.db.find({ req, collection: 'pages', where: { and: [cloneWhere(result.where)] } } as never) // actual bulk selection
  await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: f.published, operation: 'update', data: args.data } as never)).resolves.toBeDefined()
  expect(find).toHaveBeenCalledTimes(2)
})


test.each([false, true])("a nested restore using Payload's original req preserves its own draft=%s policy", async draft => {
  const f = blockSetup()
  await f.begin(true) // outer draft save
  await (async () => {
    await Promise.resolve() // initTransaction precedes buildBeforeOperation
    const args = { req: f.req, draft, collection: { config: f.collection } }
    pageGuardEnterOperation({ args, operation: 'restoreVersion' } as never)
    await pageGuardBeforeOperation({ args, operation: 'restoreVersion' } as never)
    // restoreVersion keeps original req and creates its locale-validation proxy.
    const req = new Proxy(f.req, {})
    const work = pageGuardBeforeChange({ req, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'draft' } } as never)
    if (draft) await expect(work).resolves.toBeDefined()
    else await expect(work).rejects.toMatchObject({ message: removePageMessage })
    await pageGuardAfterOperation({ req: f.req, collection: f.collection, operation: 'restoreVersion', result: {} } as never)
  })()
  await expect(f.change({ ...f.empty, _status: 'draft' })).resolves.toBeDefined()
})


test.each(['delete', 'update'] as const)('bulk %s permits two removals with a third published copy outside the change', async operation => {
  const f = blockSetup(), docs = [f.published, { ...f.published, id: 9 }]
  f.payload.documents.pages = [...docs, { ...f.published, id: 10 }]
  f.read.mockImplementation(async args => docs.find(doc => doc.id === (args as { where: { id: { equals: number } } }).where.id.equals)!)
  const req = await beginBulk(f, docs, operation)
  for (const doc of docs) {
    const work = operation === 'delete' ? pageGuardBeforeDelete({ req, collection: f.collection, id: doc.id } as never)
      : pageGuardBeforeChange({ req, collection: f.collection, originalDoc: doc, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)
    await work
  }
})

test.each(['delete', 'update'] as const)('bulk %s ignores selected pages without the block and protects selected placements', async operation => {
  for (const retained of [false, true]) {
    const f = blockSetup(), blank = { ...f.published, ...f.empty, id: 9 }
    const docs = [f.published, blank]
    f.payload.documents.pages = retained ? [...docs, { ...f.published, id: 10 }] : docs
    f.read.mockImplementation(async args => docs.find(doc => doc.id === (args as { where: { id: { equals: number } } }).where.id.equals)!)
    const req = await beginBulk(f, docs, operation)
    for (const doc of docs) {
      const work = operation === 'delete' ? pageGuardBeforeDelete({ req, collection: f.collection, id: doc.id } as never)
        : pageGuardBeforeChange({ req, collection: f.collection, originalDoc: doc, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)
      if (doc === f.published && !retained) await expect(work).rejects.toMatchObject({ code: 'locked-placement' })
      else await work
    }
  }
})

test('a failed bulk clears its operation on rollback and an unrelated single write uses its own identity', async () => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  const req = await beginBulk(f, [f.published, other], 'update')
  await killTransaction(req) // Payload's operation-level catch, e.g. access denied
  expect((f.req.context.xpPageGuardOperations as Map<string, unknown[]>).size).toBe(0)
  f.req.transactionID = f.executor.withSession({ payload: f.payload }).transactionID
  // No entry hook / execution scope available: must never adopt a stale stack.
  pageGuardOperationScope.disable()
  await expect(f.change({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
})

test('an unrelated single write cannot adopt an unmatched stale bulk entry', async () => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  await beginBulk(f, [f.published, other], 'update')
  pageGuardOperationScope.disable()
  await expect(f.change({ ...f.empty, _status: 'published' })).resolves.toBeDefined()
})

test.each(['update', 'delete'] as const)('a preceding beforeOperation hook disables bulk %s prediction and uses per-page claims', async operation => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  Object.assign(f.collection, { hooks: { beforeOperation: [vi.fn(), pageGuardEnterOperation, pageGuardBeforeOperation] } })
  const req = await beginBulk(f, [f.published, other], operation)
  const remove = (doc: typeof f.published) => operation === 'delete' ? pageGuardBeforeDelete({ req, collection: f.collection, id: doc.id } as never)
    : pageGuardBeforeChange({ req, collection: f.collection, originalDoc: doc, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)
  await remove(f.published)
  f.read.mockResolvedValue(other)
  await expect(remove(other)).rejects.toMatchObject({ code: 'locked-placement' })
})

test('a host rewrite contrary to the bulk prediction still cannot remove the last published placement', async () => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  const req = await beginBulk(f, [f.published, other], 'update')
  // Incoming data keeps the binding, but the host rewrites it away per document.
  pageGuardOperationScope.getStore()!.bulk!.change!.data = { _status: 'published' }
  await pageGuardBeforeChange({ req, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)
  f.read.mockResolvedValue(other)
  await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: other, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)).rejects.toMatchObject({ code: 'locked-placement' })
})


test.each(['outer draft', 'outer bulk'])('awaited hooks ahead of entry cannot pass %s policy to an unrelated nested write', async parent => {
  const f = blockSetup()
  let req = f.req as import('payload').PayloadRequest
  if (parent === 'outer bulk') {
    const other = { ...f.published, id: 9 }
    f.payload.documents.pages!.push(other)
    req = await beginBulk(f, [f.published, other], 'update')
  } else await f.begin(true)
  const hooks = [async () => { await Promise.resolve() }, pageGuardEnterOperation, pageGuardBeforeOperation]
  Object.assign(f.collection, { hooks: { beforeOperation: hooks } })
  let args = { req, collection: { config: f.collection }, draft: false }
  // Payload buildBeforeOperation awaits every hook, including the one ahead of
  // entry; the operation's continuation therefore retains its parent's ALS.
  for (const hook of hooks) {
    const changed = await hook({ args, operation: 'update' } as never)
    if (changed) args = changed as typeof args
  }
  const work = pageGuardBeforeChange({ req: args.req, collection: f.collection, originalDoc: f.published, operation: 'update',
    data: parent === 'outer draft' ? { _status: 'draft' } : { ...f.empty, _status: 'published' } } as never)
  if (parent === 'outer draft') await expect(work).rejects.toMatchObject({ message: removePageMessage })
  else await expect(work).resolves.toBeDefined()
})


test('an awaited hook ahead of entry cannot give a publishing restore its outer draft policy', async () => {
  const f = blockSetup()
  await f.begin(true)
  const hooks = [async () => { await Promise.resolve() }, pageGuardEnterOperation, pageGuardBeforeOperation]
  Object.assign(f.collection, { hooks: { beforeOperation: hooks } })
  let args = { req: f.req, collection: { config: f.collection }, draft: false }
  for (const hook of hooks) {
    const changed = await hook({ args, operation: 'restoreVersion' } as never)
    if (changed) args = changed as typeof args
  }
  // restoreVersion cached this original request before the beforeOperation loop.
  await expect(pageGuardBeforeChange({ req: f.req, collection: f.collection, originalDoc: f.published, operation: 'update',
    data: { ...f.empty, _status: 'draft' } } as never)).rejects.toMatchObject({ message: removePageMessage })
})


// Match buildBeforeOperation: the hook ahead of entry is awaited before entry
// runs, so ALS cannot carry the new frame into the operation's continuation.
async function beginWithBrokenOrder(f: ReturnType<typeof setup>, draft: boolean, autosave = false, req = f.req as import('payload').PayloadRequest, operation: 'update' | 'restoreVersion' | 'delete' = 'update', where?: import('payload').Where, replacement: 'none' | 'spread' | 'fresh' = 'none') {
  const hooks = [async ({ args }: { args: { req: import('payload').PayloadRequest } }) => {
    await Promise.resolve()
    if (replacement !== 'none') return { ...args, req: replacement === 'spread' ? { ...args.req } : fakeReq({ payload: args.req.payload, transactionID: args.req.transactionID }) }
  }, pageGuardEnterOperation, pageGuardBeforeOperation]
  Object.assign(f.collection, { hooks: { beforeOperation: hooks } })
  f.payload.config.collections = [f.collection as unknown as import('payload').SanitizedCollectionConfig]
  let args = { req, draft, autosave, where, collection: { config: f.collection } }
  for (const hook of hooks) {
    const changed = await hook({ args, operation, req } as never)
    if (changed) args = changed as typeof args
  }
  return args.req
}

test.each(['block', 'page'] as const)('broken entry order preserves %s draft save, autosave and publish policies', async kind => {
  for (const action of ['draft save', 'autosave', 'publish'] as const) {
    const f = kind === 'block' ? blockSetup() : setup()
    const req = await beginWithBrokenOrder(f, action !== 'publish', action === 'autosave')
    const data = action === 'publish' ? { title: 'Edited', _status: 'published' } : { slug: 'renamed', puckData: { content: [] }, _status: 'draft' }
    await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: f.published, operation: 'update', data } as never)).resolves.toBeDefined()
    if (action !== 'publish') expect(f.trace).toEqual([])
    await pageGuardAfterOperation({ req, collection: f.collection, operation: 'updateByID', result: {} } as never)
    expect((req.context.xpPageGuardOperations as Map<string, unknown[]>).size).toBe(0)
  }
})

test('broken entry order still refuses removing the last published block', async () => {
  const f = blockSetup()
  const req = await beginWithBrokenOrder(f, true)
  await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'published' } } as never))
    .rejects.toMatchObject({ message: lastPlacementMessage })
})

test.each([false, true])('a broken-order restore cannot inherit its cached parent request draft flag (restore draft=%s)', async draft => {
  const f = blockSetup()
  const parent = await beginWithBrokenOrder(f, true)
  const restore = await beginWithBrokenOrder(f, draft, false, parent, 'restoreVersion')
  // Payload retains parent and marks its context before the locale proxy.
  parent.context.isRestoringVersion = true
  await expect(pageGuardBeforeChange({ req: new Proxy(parent, {}), collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'draft' } } as never))
    .rejects.toMatchObject({ message: removePageMessage })
  await pageGuardAfterOperation({ req: restore, collection: f.collection, operation: 'restoreVersion', result: {} } as never)
  // The marker is sticky: later ambiguity may refuse, but cannot skip the rule.
  await expect(pageGuardBeforeChange({ req: parent, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'draft' } } as never)).rejects.toMatchObject({ message: removePageMessage })
})

test.each(['draft', 'bulk'] as const)('a swallowed nested write failure ends only its own frame inside a parent %s', async parentKind => {
  const f = blockSetup(), other = { ...f.published, id: 9 }
  f.payload.documents.pages!.push(other)
  const args = { req: f.req, draft: true, collection: { config: f.collection } }
  let parent: import('payload').PayloadRequest
  if (parentKind === 'bulk') parent = await beginBulk(f, [f.published, other], 'update')
  else {
    pageGuardEnterOperation({ args, operation: 'update' } as never)
    parent = (await pageGuardBeforeOperation({ args, operation: 'update' } as never) as typeof args).req
  }
  await (async () => {
    await Promise.resolve()
    const nestedArgs = { req: parent, collection: { config: f.collection } }
    pageGuardEnterOperation({ args: nestedArgs, operation: 'update' } as never)
    const nested = await pageGuardBeforeOperation({ args: nestedArgs, operation: 'update' } as never) as typeof nestedArgs
    try {
      await killTransaction(nested.req) // Local API catches the failed write first.
      throw new Error('nested write failed')
    } catch { /* host swallows the Local API error */ }
  })()
  expect(parent.transactionID).toBeUndefined() // the shared transaction still rolls back
  expect((parent.context.xpPageGuardOperations as Map<string, unknown[]>).get('pages')).toHaveLength(1)
  if (parentKind === 'draft') {
    await expect(pageGuardBeforeChange({ req: parent, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'draft' } } as never)).resolves.toBeDefined()
  } else {
    // A later document can start a fresh transaction; selection is operation-wide.
    await initTransaction(parent)
    await expect(pageGuardBeforeChange({ req: parent, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'published' } } as never))
      .rejects.toMatchObject({ message: bulkBlockRemovalCopy('Better hero') })
  }
})

test.each(['update', 'delete'] as const)('bulk %s per-document transactions retain every refusal and conservative rewrite', async operation => {
  for (const unrelatedFailure of [false, true]) {
    const f = blockSetup(), docs = [f.published, { ...f.published, id: 9 }, { ...f.published, id: 10 }]
    f.payload.documents.pages = docs
    Object.assign(f.payload.db, { bulkOperationsSingleTransaction: true })
    f.read.mockImplementation(async args => docs.find(doc => doc.id === (args as { where: { id: { equals: number } } }).where.id.equals)!)
    const req = await beginBulk(f, docs, operation)
    const errors: Array<{ id: number; message: string }> = []
    for (const doc of docs) {
      await initTransaction(req)
      try {
        if (unrelatedFailure && doc.id === 1) throw new Error('Host validation failed')
        const work = operation === 'delete' ? pageGuardBeforeDelete({ req, collection: f.collection, id: doc.id } as never)
          : pageGuardBeforeChange({ req, collection: f.collection, originalDoc: doc, operation: 'update', data: { ...f.empty, _status: 'published' } } as never)
        await expect(work).rejects.toMatchObject({ message: bulkBlockRemovalCopy('Better hero') })
        throw new Error(bulkBlockRemovalCopy('Better hero'))
      } catch (error) {
        await killTransaction(req) // Payload's per-document catch
        errors.push({ id: doc.id, message: (error as Error).message })
      }
    }
    const result = { docs: [], errors }
    await pageGuardAfterOperation({ req, collection: f.collection, operation, result } as never)
    expect(result.errors.map((error: { message: string }) => error.message)).toEqual(docs.map(doc =>
      unrelatedFailure && doc.id === 1 ? 'Host validation failed' : unrelatedFailure ? pendingBlockRemovalCopy('Better hero') : bulkBlockRemovalCopy('Better hero')))
    expect((req.context.xpPageGuardOperations as Map<string, unknown[]>).size).toBe(0)
  }
})

test('a successful per-document bulk commit detaches tracking and retains request policy', async () => {
  const f = blockSetup(), docs = [f.published, { ...f.published, id: 9 }]
  Object.assign(f.payload.db, { bulkOperationsSingleTransaction: true })
  const req = await beginBulk(f, docs, 'update')
  await commitTransaction(req)
  expect((req.context.xpPageGuardOperations as Map<string, unknown[]>).size).toBe(0)
  await pageGuardAfterOperation({ req, collection: f.collection, operation: 'update', result: { docs, errors: [] } } as never)
  expect((req.context.xpPageGuardOperations as Map<string, unknown[]>).size).toBe(0)
})


test.each([false, true])('broken-order bulk draft saves retain policy across document commits (autosave=%s)', async autosave => {
  const f = blockSetup(), docs = [f.published, { ...f.published, id: 9 }]
  Object.assign(f.payload.db, { bulkOperationsSingleTransaction: true })
  const req = await beginWithBrokenOrder(f, true, autosave, f.req, 'update', { id: { in: docs.map(doc => doc.id) } })
  for (const doc of docs) {
    await initTransaction(req)
    await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: doc, operation: 'update', data: { ...f.empty, _status: 'draft' } } as never)).resolves.toBeDefined()
    await commitTransaction(req)
  }
  expect(f.trace).toEqual([])
  await pageGuardAfterOperation({ req, collection: f.collection, operation: 'update', result: { docs, errors: [] } } as never)
  expect((req.context.xpPageGuardOperations as Map<string, unknown[]>).size).toBe(0)
})


test.each([false, true])('a cached-request restore rollback uses scoped identity or conservatively retires the caller (broken order=%s)', async broken => {
  const f = blockSetup()
  const args = { req: f.req, draft: true, collection: { config: f.collection } }
  pageGuardEnterOperation({ args, operation: 'update' } as never)
  const parent = (await pageGuardBeforeOperation({ args, operation: 'update' } as never) as typeof args).req
  await (async () => {
    await Promise.resolve()
    if (broken) await beginWithBrokenOrder(f, false, false, parent, 'restoreVersion')
    else {
      const restoreArgs = { req: parent, draft: false, collection: { config: f.collection } }
      pageGuardEnterOperation({ args: restoreArgs, operation: 'restoreVersion' } as never)
      await pageGuardBeforeOperation({ args: restoreArgs, operation: 'restoreVersion' } as never)
    }
    if (broken) parent.context.isRestoringVersion = true
    await killTransaction(parent) // restoreVersion catches using its cached req
  })()
  expect(parent.transactionID).toBeUndefined()
  if (broken) await initTransaction(parent) // a later save can start a fresh transaction
  const work = pageGuardBeforeChange({ req: parent, collection: f.collection, originalDoc: f.published, operation: 'update', data: { ...f.empty, _status: 'draft' } } as never)
  if (broken) await expect(work).rejects.toMatchObject({ message: removePageMessage })
  else {
    expect((parent.context.xpPageGuardOperations as Map<string, unknown[]>).get('pages')).toHaveLength(1)
    await expect(work).resolves.toBeDefined()
  }
})


describe.each([false, true])('parent autosave=%s', autosave => {
  for (const replacement of ['none', 'spread', 'fresh'] as const) {
    // ad404a9's unscopedRestore already recognizes an unchanged cached request.
    // Its spread/fresh restore cases lose that association; only those restore
    // cases distinguish the marker fix from the pre-existing baseline.
    const coverage = replacement === 'none' ? 'baseline: unchanged request' : `request replacement: ${replacement}`
    test.each(['restore', 'unpublish', 'trash', 'delete'] as const)(`a broken-order nested %s refuses a last-placement removal (${coverage})`, async action => {
      const f = blockSetup()
      const parent = await beginWithBrokenOrder(f, true, autosave)
      await (async () => {
        await Promise.resolve() // host hook awaits this nested Local API operation
        const operation = action === 'restore' ? 'restoreVersion' : action === 'delete' ? 'delete' : 'update'
        const returned = await beginWithBrokenOrder(f, false, false, parent, operation, undefined, replacement)
        // Only restore caches req before hooks. Ordinary operations use args.req.
        if (action === 'restore') parent.context.isRestoringVersion = true
        const req = action === 'restore' ? isolateObjectProperty(parent, ['locale', 'fallbackLocale']) : returned
        const work = action === 'delete' ? pageGuardBeforeDelete({ req, collection: f.collection, id: 1 } as never)
          : pageGuardBeforeChange({ req, collection: f.collection, originalDoc: f.published, operation: 'update', data: action === 'trash' ? { deletedAt: '2026-11-12', _status: 'draft' } : { ...f.empty, _status: 'draft' } } as never)
        await expect(work).rejects.toMatchObject({ message: removePageMessage })
        await killTransaction(req) // simulate the operation's catch
      })()
    })

    // ad404a9's afterOperation already prioritizes the returned restore token.
    test(`baseline: successful broken-order restore (${replacement}) cleans up its returned token and preserves the parent frame`, async () => {
      const f = blockSetup()
      const parent = await beginWithBrokenOrder(f, true, autosave)
      const returned = await beginWithBrokenOrder(f, false, false, parent, 'restoreVersion', undefined, replacement)
      parent.context.isRestoringVersion = true
      await pageGuardBeforeChange({ req: isolateObjectProperty(parent, ['locale', 'fallbackLocale']), collection: f.collection, originalDoc: f.published, operation: 'update', data: f.published } as never)
      await pageGuardAfterOperation({ req: returned, collection: f.collection, operation: 'restoreVersion', result: f.published } as never)
      const stacks = parent.context.xpPageGuardOperations as Map<string, Array<{ complete?: boolean }>>
      expect(stacks.get('pages')).toHaveLength(1)
      expect(stacks.get('pages')![0]!.complete).not.toBe(true)
      if (replacement === 'fresh') expect((returned.context.xpPageGuardOperations as Map<string, unknown[]>).size).toBe(0)
      await pageGuardAfterOperation({ req: parent, collection: f.collection, operation: 'updateByID', result: {} } as never)
      expect(stacks.size).toBe(0)
    })
  }
})

test.each(['unpublish', 'trash'] as const)('a top-level broken-order %s runs the placement rule', async action => {
  const f = blockSetup()
  const req = await beginWithBrokenOrder(f, false)
  await expect(pageGuardBeforeChange({ req, collection: f.collection, originalDoc: f.published, operation: 'update', data: action === 'trash' ? { deletedAt: '2026-11-12' } : { _status: 'draft' } } as never))
    .rejects.toMatchObject({ message: removePageMessage })
})

test.each(['update', 'delete'] as const)('an operation-level bulk %s failure detaches tracking; a later non-draft removal retains baseline protection', async operation => {
  const f = blockSetup()
  Object.assign(f.payload.db, { bulkOperationsSingleTransaction: true })
  const req = await beginBulk(f, [f.published], operation)
  const frame = pageGuardOperationScope.getStore()!
  // Access/selection can throw before dispatching documents; there is no afterOperation.
  await killTransaction(req)
  expect((req.context.xpPageGuardOperations as Map<string, unknown[]>).size).toBe(0)
  expect(frame.detached).toBe(true)
  // The caller continuation may retain the ALS object, but it is no longer evidence.
  await initTransaction(f.req)
  // beginBulk uses draft=false: ad404a9 also refuses this write even with its
  // stale ALS frame. The size/detached assertions above prove the cleanup fix.
  await expect(f.change({ ...f.empty, _status: 'draft' })).rejects.toMatchObject({ message: removePageMessage })
})

test('a stale no-transaction restore cannot consume the caller rollback cleanup', async () => {
  const f = blockSetup()
  delete f.req.transactionID
  const parent = await beginWithBrokenOrder(f, true)
  await beginWithBrokenOrder(f, false, false, parent, 'restoreVersion')
  await killTransaction(parent) // no transactionID: Payload does nothing, leaving a stale restore
  const stack = (parent.context.xpPageGuardOperations as Map<string, Array<{ restore: boolean; complete?: boolean }>>).get('pages')!
  expect(stack).toHaveLength(2)
  const [caller, staleRestore] = stack
  await initTransaction(parent)
  await killTransaction(parent) // the caller now fails, independently of that restore
  expect(caller!.complete).toBe(true)
  expect(staleRestore!.complete).not.toBe(true)
  expect(stack).toEqual([staleRestore])
})


test.each(['decided', 'archived'])('un-hiding a retained %s block permits draft save and publish', async status => {
  const f = blockSetup(status)
  const hidden = { ...f.block, props: { ...f.block.props, id: 'retained', _visibility: { hidden: true } } }
  Object.assign(f.published, { puckData: { content: [hidden] } })
  const shown = { puckData: { content: [{ ...hidden, props: { ...hidden.props, _visibility: {} } }] } }
  await expect(f.save({ ...shown, _status: 'draft' }, true)).resolves.toMatchObject(shown)
  await expect(f.save({ ...shown, _status: 'published' })).resolves.toMatchObject(shown)
  Object.assign(f.published, shown)
  await expect(pageGuardAfterChange({ req: f.req, collection: f.collection, doc: f.published } as never)).resolves.toBe(f.published)
})

test.each(['puck', 'blocks'] as const)('localized %s publish records a French-only placement and locks it using flattened predicates', async editor => {
  const f = blockSetup('running', true, editor)
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }], fallback: true } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }, { name: 'editor', type: 'text', localized: true }]
  f.options.blocks = { collections: [{ slug: 'pages', field: 'layout', appliesTo: doc => {
    expect(typeof doc.editor).toBe('string'); return doc.editor === 'blocks'
  } }] }
  f.req.locale = 'en'; f.req.fallbackLocale = 'null'
  Object.assign(f.published, { editor: { en: editor, fr: editor }, [f.field]: { en: f.content([]), fr: f.content([f.block]) } })
  await f.save({ editor, ...f.empty, _status: 'published' })
  expect(experimentLocks(f).map(c => c.params)).toContainEqual(['2'])
  await pageGuardAfterChange({ req: f.req, collection: f.collection, doc: { ...f.published, editor } } as never)
  expect(f.executor.calls.filter(call => call.text.includes('jsonb_array_elements') && call.text.startsWith('UPDATE')).map(call => call.params?.slice(1, 3))).toContainEqual([2, 1])
})


test.each(['remove-block', 'unpublish', 'trash', 'delete'] as const)('an aborted request retains the normal %s hook outcome', async operation => {
  const f = blockSetup()
  const controller = new AbortController(); controller.abort()
  Object.assign(f.req, { signal: controller.signal })
  f.payload.documents.pages!.push({ ...f.published, id: 9 })
  const work = () => operation === 'delete' ? f.remove() : f.save(operation === 'remove-block' ? { ...f.empty, _status: 'published' }
    : operation === 'unpublish' ? { _status: 'draft' } : { deletedAt: '2026-11-19' })
  if (operation === 'delete') await expect(work()).resolves.toBeUndefined()
  else await expect(work()).resolves.toBeDefined()
  expect(f.req.signal).toBe(controller.signal)
  f.payload.documents.pages!.pop()
  await expect(work()).rejects.toMatchObject({ code: 'locked-placement' })
})


test.each(['rename', 'unpublish', 'delete'] as const)('localized page paths protect the non-default language on %s and use real sorted lock keys', async action => {
  const f = setup()
  f.payload.config.collections = [{ ...f.collection, fields: [{ name: 'slug', type: 'text', localized: true }] }] as never
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }] } })
  Object.assign(f.published, { slug: { en: 'unrelated', fr: 'original' } })
  Object.assign(f.payload.db, { findVersions: vi.fn(async () => ({ docs: [] })) })
  f.req.locale = 'fr'; f.req.fallbackLocale = false
  f.req.transactionID = f.executor.withSession({ payload: f.payload }).transactionID
  const work = action === 'delete' ? f.remove() : f.save(action === 'rename' ? { slug: 'renamed', _status: 'published' } : { _status: 'draft' }, false)
  await expect(work).rejects.toMatchObject({ code: 'locked-placement' })
  const paths = f.executor.calls.filter(call => call.text.includes("hashtext('xp:pagepath')")).flatMap(call => call.params)
  expect(paths).toEqual(action === 'rename' ? ['/original', '/renamed', '/unrelated'] : ['/original', '/unrelated'])
})

test.each(['puck', 'blocks'] as const)('first French %s publish locks the English placement stored only in the draft', async editor => {
  const f = blockSetup('running', true, editor)
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }] } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
  Object.assign(f.published, { _status: 'draft', [f.field]: { en: f.content([f.block]), fr: f.content([]) } })
  Object.assign(f.payload.db, { findVersions: vi.fn(async () => ({ docs: [] })) })
  f.req.locale = 'fr'; f.req.fallbackLocale = false
  await f.save({ ...f.empty, _status: 'published' }, false)
  expect(experimentLocks(f).map(call => call.params)).toContainEqual(['2'])
})


test('a first localized publish uses other-language content from the latest draft version', async () => {
  const f = blockSetup()
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }] } })
  f.payload.config.collections[0]!.fields = [{ name: f.field, type: 'json', localized: true }]
  Object.assign(f.published, { _status: 'draft', [f.field]: { en: f.content([]), fr: f.content([]) } })
  Object.assign(f.payload.db, { findVersions: vi.fn(async ({ where }) => ({ docs: JSON.stringify(where).includes('latest')
    ? [{ version: { ...f.published, [f.field]: { en: f.content([f.block]), fr: f.content([]) } } }] : [] })) })
  f.req.locale = 'fr'; f.req.fallbackLocale = false
  await f.save({ ...f.empty, _status: 'published' }, false)
  expect(experimentLocks(f).map(call => call.params)).toContainEqual(['2'])
})

test.each([false, true])('nonlocalized save preserves baseline IO (site localization=%s)', async localized => {
  const f = setup()
  if (localized) Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }] } })
  f.payload.config.collections = [{ ...f.collection, fields: [{ name: 'slug', type: 'text' }] }] as never
  await expect(f.save({ title: 'Updated', _status: 'published' })).resolves.toBeDefined()
  expect(f.payload.db.findVersions).not.toHaveBeenCalled()
  expect(f.read).toHaveBeenCalledTimes(1)
  expect(f.payload.calls.filter(call => call.method === 'find')).toEqual([])
})

test.each(['bulk', 'updateByID', 'restore'] as const)('localized page guard mirrors the %s merge base for shared status', async path => {
  const f = setup()
  Object.assign(f.payload.config, { localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }] } })
  f.payload.config.collections = [{ ...f.collection, fields: [{ name: 'slug', type: 'text', localized: true }] }] as never
  Object.assign(f.published, { slug: { en: 'original', fr: 'french' } })
  const latest = { ...f.published, slug: { en: 'draft-rename', fr: 'french' } }
  Object.assign(f.payload.db, { findVersions: vi.fn(async () => ({ docs: [{ version: latest }] })) })
  f.req.locale = 'fr'
  const operation = path === 'restore' ? 'restoreVersion' : 'update'
  const args = { req: f.req, draft: false, collection: { config: f.collection },
    ...(path === 'bulk' ? { where: { id: { equals: 1 } } } : { id: path === 'restore' ? 9 : 1 }) }
  pageGuardEnterOperation({ args, operation } as never)
  const returned = pageGuardBeforeOperation({ args, operation } as never) as typeof args
  const work = pageGuardBeforeChange({ req: returned.req, collection: f.collection, originalDoc: { id: 1, slug: 'french', _status: 'published' }, operation: 'update',
    data: { slug: 'french', _status: 'published' } } as never)
  if (path === 'updateByID' || path === 'restore') await expect(work).rejects.toMatchObject({ code: 'locked-placement' })
  else await expect(work).resolves.toBeDefined()
})


test.each(['restore-version', 'duplicate'] as const)('new nesting cannot be published through %s', async mode => {
  const f = setup('draft')
  Object.assign(f.payload.config.custom!.xp, { puck: { enabled: true, collections: ['pages'] } })
  const inner = { type: 'ExperimentSlot', props: { id: 'inner', experiment: { slug: 'inner' }, control: [] } }
  const data = { _status: 'published', puckData: { content: [{ type: 'ExperimentSlot', props: { id: 'outer', experiment: { slug: 'outer' }, control: [inner] } }] } }
  if (mode === 'restore-version') {
    await f.begin(false, 'restoreVersion')
    await expect(f.change(data)).rejects.toThrow("so this page can't be published")
    await f.end('restoreVersion')
    await f.begin(true, 'restoreVersion')
    await expect(f.change(data)).resolves.toEqual(data)
    await f.end('restoreVersion')
  } else {
    // Duplicate publishes the copied document through collection create hooks.
    await expect(pageGuardBeforeChange({ req: f.req, collection: f.collection, operation: 'create', originalDoc: {}, data } as never))
      .rejects.toThrow("so this page can't be published")
  }
})
