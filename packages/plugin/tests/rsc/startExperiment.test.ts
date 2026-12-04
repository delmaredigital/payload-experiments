import { createLocalReq } from 'payload'
import { beforeEach, expect, expectTypeOf, test, vi } from 'vitest'
import { XpRefusal } from '../../src/errors.js'
import type { StartExperimentResult, StartExperimentWarning } from '../../src/exports/index.js'
import { startExperiment } from '../../src/exports/rsc.js'
import { start } from '../../src/transitions/start.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'
import { sampleOptions } from '../collections/fixtures.js'

vi.mock('payload', async importOriginal => ({ ...await importOriginal<typeof import('payload')>(), createLocalReq: vi.fn() }))
vi.mock('../../src/transitions/start.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/transitions/start.js')>(), start: vi.fn(),
}))

const options = sampleOptions()
const payload = fakePayload({ config: { custom: { xp: options } }, collections: { 'xp-experiments': [{ id: 'uuid', slug: 'test' }] } })
const core = vi.mocked(start)
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createLocalReq).mockImplementation(async (_options, payload) => fakeReq({ payload, user: null }))
})

test('returns the new phase, revision and warnings and gives the core an actor-less request', async () => {
  const warnings: StartExperimentWarning[] = [{ metricId: 'goal-id', message: 'Fewer than 20 history units; no cap was applied.' }]
  core.mockResolvedValueOnce({ doc: { id: 'uuid', phase: 2 }, revision: 3, detail: warnings })
  const result: StartExperimentResult = await startExperiment(payload, { experiment: { slug: 'test' } })
  expect(result).toEqual({ status: 'started', phase: 2, revision: 3, warnings })
  expect(core).toHaveBeenCalledWith(expect.objectContaining({ user: null }), { experimentId: 'uuid', options, system: true, onlyIfNeverStarted: undefined })
})

test('passes the first-start option to the core and returns a typed detail', async () => {
  const message = 'Only a draft that has never started can start this way. The test is currently stopped.'
  const detail = { status: 'stopped', phase: 2 } as const
  core.mockRejectedValueOnce(new XpRefusal('first-start-only', message, detail, 409))
  const result = await startExperiment(payload, { experiment: { id: 'uuid' }, onlyIfNeverStarted: true })
  expect(result).toEqual({ status: 'refused', code: 'first-start-only', message, detail })
  if (result.status !== 'refused' || result.code !== 'first-start-only') throw new Error('Expected first-start-only refusal')
  expectTypeOf(result.detail).toEqualTypeOf<{ status: 'draft' | 'running' | 'paused' | 'stopped' | 'decided' | 'archived'; phase: number }>()
  expect(core).toHaveBeenCalledWith(expect.objectContaining({ user: null }), { experimentId: 'uuid', options, system: true, onlyIfNeverStarted: true })
})

test('returns the original refusal code, message and optional detail', async () => {
  const detail = { missing: ['variantA'] }
  core.mockRejectedValueOnce(new XpRefusal('flag-placement-missing', 'Check the flag placements.', detail, 422))
  await expect(startExperiment(payload, { experiment: { id: 'uuid' } })).resolves.toEqual({
    status: 'refused', code: 'flag-placement-missing', message: 'Check the flag placements.', detail,
  })
})

test('returns not-found for an unknown slug or id', async () => {
  await expect(startExperiment(payload, { experiment: { slug: 'missing' } })).resolves.toEqual({ status: 'not-found' })
  expect(core).not.toHaveBeenCalled()
  core.mockRejectedValueOnce(new XpRefusal('not-found', 'Experiment not found', undefined, 404))
  await expect(startExperiment(payload, { experiment: { id: 'missing' } })).resolves.toEqual({ status: 'not-found' })
})

test('refuses a caller transaction before creating a request or calling the core', async () => {
  const req = { transactionID: Promise.resolve('outer') }
  await expect(startExperiment(payload, { experiment: { slug: 'test' }, req })).resolves.toEqual({
    status: 'refused', code: 'transaction-open', message: 'Call startExperiment after your transaction commits.',
  })
  expect(createLocalReq).not.toHaveBeenCalled()
  expect(core).not.toHaveBeenCalled()
})

test.each([
  new Error('database unavailable'),
  new XpRefusal('commit-unverified', 'The transition commit could not be verified.', undefined, 500),
])('throws %s', async error => {
  core.mockRejectedValueOnce(error)
  await expect(startExperiment(payload, { experiment: { id: 'uuid' } })).rejects.toBe(error)
})
