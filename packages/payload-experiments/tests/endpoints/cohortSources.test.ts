import { expect, test, vi } from 'vitest'
import { buildEndpoints } from '../../src/endpoints/index.js'
import { cohortDependencies } from '../../src/db/cohorts.js'
import { fixture } from '../admin/results/fixtures.js'
import { readSnapshots } from '../../src/endpoints/results.js'
import type { ResolvedOptions } from '../../src/types/contracts.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'

vi.mock('../../src/db/cohorts.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/db/cohorts.js')>(),
  latestCohortRounds: vi.fn(async (_exec, ids) => records.filter(record => ids.includes(record.experiment) && record.phaseKind === 'test')
    .filter(record => !records.some(other => other.experiment === record.experiment && other.phaseKind === 'test' && other.phase > record.phase))
    .map(record => ({ ...record, id: record.experiment }))),
  cohortDependencies: vi.fn(async (_exec, id) => id === 'cycle' ? ['middle'] : id === 'middle' ? ['current'] : []),
}))
vi.mock('../../src/endpoints/results.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/endpoints/results.js')>(),
  readSnapshots: vi.fn(async () => []),
}))

const arms = [{ key: 'control', label: 'Original', kind: 'control' }]
const metricDefinitions = [{ metricId: 4, name: 'Frozen goal' }]
const startedAt = '2026-10-03T00:00:00.000Z'
const endedAt = '2026-10-24T00:00:00.000Z'
const tests = [
  { id: 'earlier', name: 'Newsletter', slug: 'email-cta', phase: 2, status: 'stopped' },
  { id: 'draft', name: 'Newsletter draft', slug: 'draft', phase: 0, status: 'draft' },
  { id: 'canceled', name: 'Canceled restart', slug: 'canceled', phase: 0, status: 'draft' },
  { id: 'discarded', name: 'Discarded winner', slug: 'discarded', phase: 3, status: 'archived' },
  { id: 'rollout', name: 'Newsletter rollout', slug: 'rollout', phase: 2, status: 'decided' },
  { id: 'current', name: 'Newsletter current', slug: 'current', phase: 1, status: 'running' },
  { id: 'cycle', name: 'Newsletter cycle', slug: 'cycle', phase: 1, status: 'paused' },
  { id: 'live', name: 'Newsletter live', slug: 'live', phase: 1, status: 'running' },
]
const records = ['earlier', 'rollout', 'current', 'cycle', 'live'].map((experiment, index) => ({
  id: index + 1, experiment, phase: experiment === 'earlier' ? 2 : 1, phaseKind: experiment === 'rollout' ? 'rollout' : 'test',
  arms, metricDefinitions, startedAt, endedAt: experiment === 'live' ? null : endedAt,
}))
records.push({ ...records[0]!, id: 6, phase: 1 },
  { ...records[0]!, id: 7, experiment: 'canceled', phase: 1 },
  { ...records[0]!, id: 8, experiment: 'discarded', phase: 2 },
  { ...records[0]!, id: 9, experiment: 'discarded', phase: 3, phaseKind: 'rollout' })

async function request(query = '', { manage = true, readResults = true } = {}) {
  const payload = fakePayload({ collections: {
    'xp-experiments': tests.map(doc => ({ ...doc, unitType: 'visitor', startedAt, stoppedAt: endedAt,
      arms: [{ ...arms[0], label: 'Current label' }], metrics: { primary: 3 } })),
    'xp-phases': records,
    'xp-metrics': [{ id: 3, name: 'Current goal' }],
  } })
  const find = payload.find.bind(payload)
  const searchFind = vi.fn((args: Parameters<typeof find>[0]) => {
    if (args.collection !== 'xp-experiments') return find(args)
    const where = args.where
    const filters = (where?.and ?? []) as Array<Record<string, unknown>>
    const term = filters.flatMap(filter => (filter.or as Array<{ name?: { contains?: string } }> ?? []))
      .find(filter => filter.name)?.name?.contains?.toLowerCase()
    return find({ ...args, where: { and: filters.filter(filter => !filter.or && !filter.phase && !filter.id) } }).then(result => {
      const excluded = filters.find(filter => filter.id)?.id as { not_equals?: string } | undefined
      return { ...result, docs: result.docs.filter(doc => doc.id !== excluded?.not_equals &&
        (!term || [doc.name, doc.slug].some(value => String(value).toLowerCase().includes(term)))) }
    })
  })
  payload.find = searchFind as typeof payload.find
  const req = fakeReq({ payload, user: { id: 1 }, url: `https://host/api/xp/cohort-sources${query}` })
  const options = { access: { manage: () => manage, readResults: () => readResults } } as unknown as ResolvedOptions
  const endpoint = buildEndpoints({ options }).find(route => route.path === '/xp/cohort-sources')!
  const response = await endpoint.handler(req)
  for (const call of payload.calls) expect(call.args).toMatchObject({ req, overrideAccess: false })
  return { response, payload }
}

test('only managers can list cohort sources', async () => {
  const { response, payload } = await request('', { manage: false })
  expect(response.status).toBe(403)
  expect(payload.calls).toEqual([])
})

test('without phase access the manager sees only "Latest round": no round number, no dates, no sizes', async () => {
  vi.mocked(readSnapshots).mockClear()
  const { response, payload } = await request('?q=EMAIL', { readResults: false })
  const { docs } = await response.json()
  expect(docs).toMatchObject([{ id: 'earlier', rounds: [{
    phase: null, startedAt: null, endedAt: null, closedAt: null,
    arms: [{ label: 'Current label' }], goals: [{ metricId: 3, name: 'Current goal' }],
  }] }])
  expect(docs[0].rounds).toHaveLength(1)
  expect(JSON.stringify(docs)).not.toContain(endedAt)
  expect(docs[0].rounds[0]).not.toHaveProperty('estimate')
  expect(payload.calls.some(call => call.args.collection === 'xp-phases')).toBe(false)
  expect(readSnapshots).not.toHaveBeenCalled()
})

test('filters cycles and the current test, prioritizes live tests and returns only frozen test rounds and available sizes', async () => {
  vi.mocked(cohortDependencies).mockClear()
  const original = fixture('T7')
  const goal = original.metrics[0]!
  vi.mocked(readSnapshots).mockResolvedValueOnce([{
    id: 50, experiment: 'earlier', phase: 2, computedAt: endedAt,
    snapshot: { ...original, exposures: { ...original.exposures, perArm: { control: 1240 } }, metrics: [
      { ...goal, metricId: 4, perArm: [{ ...goal.perArm[0]!, arm: 'control', converters: 100 }] },
    ] },
  }])
  const { response } = await request('?q=NeWsLeTtEr&exclude=current')
  const { docs } = await response.json()
  expect(docs.map((doc: { id: string }) => doc.id)).toEqual(['live', 'earlier'])
  expect(docs[0].rounds[0].closedAt).toBeNull()
  expect(docs[0].rounds[0]).not.toHaveProperty('estimate')
  expect(docs[1].rounds).toEqual([
    { phase: 2, startedAt, endedAt, closedAt: '2026-10-25T00:00:00.000Z', arms, goals: [{ metricId: 4, name: 'Frozen goal' }],
      estimate: { computedAt: endedAt, perArm: { control: { exposed: 1240, converters: { 4: 100 } } } } },
    { phase: 1, startedAt, endedAt, closedAt: '2026-10-25T00:00:00.000Z', arms, goals: [{ metricId: 4, name: 'Frozen goal' }] },
  ])
  expect(cohortDependencies).toHaveBeenCalledWith(expect.anything(), 'middle')
})

test.each(['?q=%00', '?q=a&q=b', '?exclude=', '?exclude=%00'])('invalid query %s gets a 400', async query => {
  const { response } = await request(query)
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ errors: [{ code: 'invalid-body' }] })
})

test('the latest test round survives canceling a restart and discarding a rollout winner', async () => {
  for (const readResults of [true, false]) {
    const canceled = await request('?q=canceled', { readResults })
    expect((await canceled.response.json()).docs).toMatchObject([{ id: 'canceled', rounds: [{ phase: readResults ? 1 : null }] }])
    const discarded = await request('?q=discarded', { readResults })
    expect((await discarded.response.json()).docs).toMatchObject([{ id: 'discarded', rounds: [{ phase: readResults ? 2 : null }] }])
  }
})
