import { type CollectionConfig } from 'payload'
import { createLocalReq } from '../src/payloadCompat.js'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { addHoldout, defaultArms } from '../src/collections/experiments/armInvariants.js'
import { handleSummary } from '../src/endpoints/summary.js'
import { addVersionArms, removeVersionArms, renameVersionArms } from '../src/puck/editor/armWrites.js'
import { splitEvenly } from '../src/arms/model.js'
import { nextStep } from '../src/testSurface/surface/readiness/readiness.model.js'
import { preflightData } from '../src/transitions/preflightData.js'
import { readPhaseRecord } from '../src/transitions/phaseRecord.js'
import { start } from '../src/transitions/start.js'
import { stop } from '../src/transitions/stop.js'
import type { Arm, ResolvedOptions } from '../src/types/contracts.js'
import { createIntegrationHarness } from './harness.js'

let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let goal: number | string
beforeAll(async () => {
  harness = await createIntegrationHarness({
    localization: { defaultLocale: 'en-US', fallback: false, locales: [{ code: 'en-US', label: 'English' }, { code: 'en-GB', label: 'English' }] },
    puckCollections: ['version-pages', 'localized-version-pages'],
    collections: ['version-pages', 'localized-version-pages'].map((slug): CollectionConfig => ({ slug, versions: { drafts: true },
      access: { create: () => true, read: () => true, update: () => true, delete: () => true, readVersions: () => true, unlock: () => true },
      fields: [{ name: 'title', type: 'text' }, { name: 'puckData', type: 'json', localized: slug === 'localized-version-pages' }],
    })),
  })
  const metric = await harness.payload.create({ collection: 'xp-metrics', req: await request(), overrideAccess: true,
    data: { name: 'Goal', slug: 'goal', source: 'binomial', direction: 'increase' } })
  goal = metric.id
})
afterAll(async () => { await harness?.teardown() })

const request = () => createLocalReq({}, harness.payload)
const options = () => harness.payload.config.custom!.xp as ResolvedOptions
const text = (id: string, value: string) => ({ type: 'Text', props: { id, text: value } })
function pageData(experiment: { slug: string; id: string | number }, filled: boolean) {
  return { content: [{ type: 'ExperimentSlot', props: { id: 'test-block',
    experiment: { id: experiment.id, slug: experiment.slug }, control: [text('original', 'Original')],
    variantA: filled ? [text('variant', 'Different content')] : [], variantB: [], variantC: [],
  } }] }
}

async function createTest(slug: string, arms = defaultArms('block')) {
  return harness.payload.create({ collection: 'xp-experiments', req: await request(), overrideAccess: true, data: {
    name: 'Test', slug, kind: 'block', unitType: 'visitor', allocation: 100, exposurePolicy: 'render',
    arms, metrics: { primary: goal }, analysis: { plannedDurationDays: 14 },
  } })
}

async function stoppedTest(slug: string, arms = defaultArms('block')) {
  const { payload } = harness
  const doc = await createTest(slug, arms)
  const experiment = { id: doc.id, slug }
  const page = await payload.create({ collection: 'version-pages', req: await request(), overrideAccess: false,
    data: { title: 'Home', puckData: pageData(experiment, true), _status: 'published' } })
  const { doc: running } = await start(await request(), { experimentId: doc.id, options: options() })
  const { doc: stopped } = await stop(await request(), { experimentId: doc.id })
  expect(stopped).toMatchObject({ status: 'stopped', phase: 1 })
  return { experiment, page, running, stopped }
}

test('a saved Puck draft with content leaves Start blocked until that version is published', async () => {
  const { experiment, page } = await stoppedTest('draft-content')
  const { payload } = harness
  const args = { experimentId: experiment.id, options: options() }
  const summaryNext = async () => {
    const req = await createLocalReq({ urlSuffix: `/api/xp/experiments/summary?ids=${encodeURIComponent(experiment.id)}` }, payload)
    const summary = await (await handleSummary(req, args)).json()
    return summary[experiment.id].next
  }
  await payload.update({ collection: 'version-pages', id: page.id, req: await request(), overrideAccess: false,
    draft: false, data: { puckData: pageData(experiment, false), _status: 'published' } })
  expect(await summaryNext()).toEqual({ code: 'empty-slot', detail: { missing: ['variantA'] } })
  await payload.update({ collection: 'version-pages', id: page.id, req: await request(), overrideAccess: false,
    draft: true, data: { puckData: pageData(experiment, true) } })
  expect(await summaryNext()).toEqual({ code: 'empty-slot', detail: { missing: ['variantA'], draftReady: ['variantA'] } })

  const answer = (await preflightData(await request(), args))!
  expect(answer.placements).toMatchObject([
    { id: page.id, detail: 'Published', slots: { variantA: 0 } },
    { id: page.id, detail: 'Draft', slots: { variantA: 1 } },
  ])
  expect(answer.checks).toContainEqual(expect.objectContaining({ code: 'empty-slot', ok: false }))
  await expect(start(await request(), args)).rejects.toMatchObject({ code: 'empty-slot' })
  expect(nextStep(answer, { arms: defaultArms('block'), unitType: 'visitor', placements: answer.placements }))
    .toMatchObject({ sentence: 'Variant A has content in the draft of Home. Publish the page.', nextStep: 'Publish the page' })

  await payload.update({ collection: 'version-pages', id: page.id, req: await request(), overrideAccess: false,
    draft: false, data: { puckData: pageData(experiment, true), _status: 'published' } })
  expect((await preflightData(await request(), args))?.checks).toContainEqual({ code: 'empty-slot', ok: true })
  expect((await start(await request(), args)).doc).toMatchObject({ status: 'running', phase: 2 })
}, 30_000)

test('preflight keeps same-label locales and partially filled draft blocks distinct', async () => {
  const { payload } = harness
  const collection = 'localized-version-pages'
  const slug = 'localized-draft-content'
  const { id } = await createTest(slug)
  const experiment = { id, slug }
  const empty = pageData(experiment, false)
  const page = await payload.create({ collection, req: await request(), overrideAccess: false, locale: 'en-US',
    data: { title: 'Localized home', puckData: empty, _status: 'published' } })
  await payload.update({ collection, id: page.id, req: await request(), overrideAccess: false, locale: 'en-GB',
    data: { puckData: empty, _status: 'published' } })

  const first = pageData(experiment, true).content[0]!
  const second = { ...empty.content[0]!, props: { ...empty.content[0]!.props, id: 'second-block' } }
  await payload.update({ collection, id: page.id, req: await request(), overrideAccess: false, locale: 'en-US', draft: true,
    data: { puckData: { content: [first, second] } } })

  const answer = (await preflightData(await request(), { experimentId: id, options: options(), placementLocale: 'en-GB' }))!
  expect(answer.contentLocales).toEqual({ selected: 'en-GB', labels: { 'en-US': 'English', 'en-GB': 'English' } })
  expect(answer.checks.find(check => check.code === 'empty-slot')?.detail).toEqual([
    expect.objectContaining({ id: page.id, localeCodes: ['en-US', 'en-GB'] }),
  ])
  expect(answer.placements).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: page.id, detail: 'Draft', localeCodes: ['en-US'], partlyFilledSlots: ['variantA'] }),
  ]))
  expect(nextStep(answer, { arms: defaultArms('block'), unitType: 'visitor', placements: answer.placements, contentLocales: answer.contentLocales })?.sentence)
    .toBe('Fill Variant A in the empty Test blocks on Localized home · Languages: English (en-US).\nAdd content for Variant A on Localized home · Languages: English (en-GB).')
}, 30_000)

test('stopped version edits persist canonical slots and restart freezes them only in the new round', async () => {
  const { experiment, running, stopped } = await stoppedTest('edited-versions', addHoldout(defaultArms('block')))
  const { payload } = harness
  const save = async (arms: Arm[]) => payload.update({ collection: 'xp-experiments', id: experiment.id, req: await request(),
    overrideAccess: false, data: { arms } })
  for (const slot of [null, 'variantB']) {
    const saved = await save(stopped.arms.map((arm: Arm) =>
      arm.kind === 'variant' ? { ...arm, slot } as Arm : arm.kind === 'holdout' ? { ...arm, slot: 'control' } : arm))
    expect(saved.arms[1].slot).toBe('variantA')
    expect(saved.arms[2].slot).toBeFalsy()
  }
  const removed = await save(removeVersionArms(stopped.arms, 'variantA'))
  const readded = await save(addVersionArms(removed.arms))
  const renamed = await save(renameVersionArms(readded.arms, 'variantA', 'Different name'))
  const split = await save(splitEvenly(renamed.arms))
  expect(split.arms[1]).toMatchObject({ key: 'variantA', slot: 'variantA', label: 'Different name', weight: 45 })
  expect(split.arms[2]).toMatchObject({ key: 'holdout', weight: 10 })
  expect(split.arms[2].slot).toBeFalsy()
  const { doc: restarted } = await start(await request(), { experimentId: experiment.id, options: options() })
  expect(restarted.phase).toBe(2)
  expect(restarted.seed).not.toBe(running.seed)
  expect((await readPhaseRecord(await request(), experiment.id, 1)).arms[1]).toMatchObject({ key: 'variantA', slot: 'variantA', label: 'Variant A' })
  expect((await readPhaseRecord(await request(), experiment.id, 2)).arms[1]).toMatchObject({ key: 'variantA', slot: 'variantA', label: 'Different name' })
}, 30_000)

test.each([null, 'variantB'])('Start repairs a legacy slot (%s) without an edit and an ordinary locked write repairs it too', async slot => {
  const slug = slot === null ? 'legacy-missing-slot' : 'legacy-mismatched-slot'
  const { id } = await createTest(slug)
  const { payload, pool, schemaName } = harness
  await payload.create({ collection: 'version-pages', req: await request(), overrideAccess: false,
    data: { title: 'Home', puckData: pageData({ id, slug }, true), _status: 'published' } })
  const corrupt = () => pool.query(`UPDATE "${schemaName}".xp_experiments_arms SET slot = $1
    WHERE _parent_id = $2 AND key = 'variantA'`, [slot, id])
  const readStored = async () => (await pool.query(`SELECT slot FROM "${schemaName}".xp_experiments_arms
    WHERE _parent_id = $1 AND key = 'variantA'`, [id])).rows[0]?.slot
  await corrupt()
  expect(await readStored()).toBe(slot)
  const args = { experimentId: id, options: options() }
  const answer = (await preflightData(await request(), args))!
  expect(answer.placements).toEqual([expect.objectContaining({ ok: true })])
  expect(answer.checks.filter(check => !check.ok)).toEqual([])
  expect((await start(await request(), args)).doc).toMatchObject({ status: 'running', phase: 1 })
  expect(await readStored()).toBe('variantA')
  expect((await readPhaseRecord(await request(), id, 1)).arms[1]).toMatchObject({ key: 'variantA', slot: 'variantA' })

  await corrupt()
  await payload.update({ collection: 'xp-experiments', id, req: await request(), overrideAccess: false, data: { name: 'Updated name' } })
  expect(await readStored()).toBe('variantA')

  await corrupt()
  expect((await stop(await request(), { experimentId: id })).doc.status).toBe('stopped')
  expect(await readStored()).toBe('variantA')
}, 30_000)

test.each(['running', 'stopped', 'draft'])('Restore repairs a pre-repair version after the %s row was repaired', async status => {
  const { payload, pool, schemaName } = harness
  const slug = `restore-legacy-${status}`
  const { id } = await createTest(slug, addHoldout(defaultArms('block')))
  if (status !== 'draft') {
    await payload.create({ collection: 'version-pages', req: await request(), overrideAccess: false,
      data: { title: 'Home', puckData: pageData({ id, slug }, true), _status: 'published' } })
    await start(await request(), { experimentId: id, options: options() })
    if (status === 'stopped') await stop(await request(), { experimentId: id })
  }

  // Seed the live row and a historical version as they existed before the repair.
  await pool.query(`UPDATE "${schemaName}".xp_experiments_arms SET slot = 'variantB'
    WHERE _parent_id = $1 AND key = 'variantA'`, [id])
  const original = await payload.findByID({ collection: 'xp-experiments', id, req: await request(), overrideAccess: false, depth: 0 })
  expect(original.arms[1].slot).toBe('variantB')
  const version = await payload.db.createVersion({ collectionSlug: 'xp-experiments', parent: id, versionData: original,
    autosave: false, createdAt: original.createdAt, updatedAt: original.updatedAt })
  const repaired = await payload.update({ collection: 'xp-experiments', id, req: await request(), overrideAccess: false,
    data: { name: 'After repair' } })
  expect(repaired.arms[1].slot).toBe('variantA')

  const restored = await payload.restoreVersion({ collection: 'xp-experiments', id: version.id, req: await request(), overrideAccess: false })
  expect(restored).toMatchObject({ id, status, name: original.name })
  expect(restored.arms).toEqual(repaired.arms)
  const saved = await payload.findByID({ collection: 'xp-experiments', id, req: await request(), overrideAccess: false, depth: 0 })
  expect(saved.arms).toEqual(repaired.arms)
}, 30_000)
