import { afterEach, expect, test, vi } from 'vitest'
import { defaultArms } from '../../src/collections/experiments/armInvariants.js'
import { addMetric } from '../../src/transitions/addMetric.js'
import { allocate } from '../../src/transitions/allocate.js'
import { cancelSchedule } from '../../src/transitions/cancelSchedule.js'
import { decide } from '../../src/transitions/decide.js'
import { pauseExperiment } from '../../src/transitions/pause.js'
import { rescheduleExperiment } from '../../src/transitions/reschedule.js'
import { resumeExperiment } from '../../src/transitions/resume.js'
import { stop } from '../../src/transitions/stop.js'
import { fakePayload } from '../_fakes/payload.js'
import { createFakeExecutor } from '../_fakes/executor.js'
import { sampleOptions } from '../collections/fixtures.js'

const startedAt = '2026-12-04T12:00:00.000Z'
const pausedAt = '2026-12-04T13:00:00.000Z'
const resumedAt = '2026-12-04T14:00:00.000Z'
const endAt = '2026-12-04T15:00:00.000Z'
afterEach(() => vi.useRealTimers())

function fixture(phaseKind = 'test') {
  vi.setSystemTime(new Date(pausedAt))
  const options = sampleOptions()
  const executor = createFakeExecutor()
  const schedule = { startAt: startedAt, endAt, timeZone: 'UTC', windows: [] }
  const arms = defaultArms('code')
  const payload = fakePayload({ executor, config: { custom: { xp: options } },
    overrides: { findGlobal: vi.fn(async () => ({ flagDefaults: {} })) },
    collections: {
      'xp-experiments': [{ id: 1, slug: 'hero', name: 'Hero', kind: 'code', status: 'running', unitType: 'visitor', arms,
        allocation: 2, phase: 1, seed: 'original|', startedAt, schedule, claimFrom: startedAt, claimTo: endAt, layer: 3, layerSlices: [4, 7] }],
      'xp-phases': [{ id: 9, experiment: 1, phase: 1, phaseKind, seed: 'original|', startedAt, arms, allocation: 2, targeting: [], schedule }],
    },
  })
  let revision = 8
  executor.query = async <R>(text: string, params: unknown[] = []) => {
    executor.calls.push({ text, params })
    let rows: unknown[] = []
    if (text.includes(' AS slices,')) rows = payload.documents['xp-experiments']!.filter(doc => doc.layer === params[0]).map(doc => ({ ...doc, slices: doc.layerSlices }))
    if (text.includes('txid_current()')) rows = [{ xid: '10' }]
    if (text.includes('txid_status(')) rows = [{ status: 'committed' }]
    if (text.includes('RETURNING "revision"')) rows = [{ revision: ++revision }]
    return { rows: rows as R[], rowCount: 1 }
  }
  const experiment = payload.documents['xp-experiments']![0]!
  const phase = payload.documents['xp-phases']![0]!
  const find = payload.find.bind(payload)
  vi.spyOn(payload, 'find').mockImplementation(async args => {
    const result = await find(args)
    if (args.collection === 'xp-experiments' && args.depth === 1) {
      result.docs = result.docs.filter(doc => doc.id === 1).map(doc => ({ ...doc, layer: { id: 3, slug: 'homepage' } }))
    }
    return result
  })
  const req = executor.withSession({ payload })
  Object.assign(req, { user: { id: 73 } })
  return { req, payload, experiment, phase, options, executor }
}

test('Pause and Resume audit the same round, preserving its seed and slices', async () => {
  const { req, experiment, phase } = fixture()
  expect(await pauseExperiment(req, 1, { reason: 'Approval' })).toMatchObject({
    revision: 9, doc: { status: 'paused', pausedAt, pausedBy: '73', pauseReason: 'Approval', layerSlices: [4, 7], claimTo: endAt },
  })
  expect(phase.pauses).toEqual([{ from: pausedAt, by: '73', reason: 'Approval' }])
  await expect(allocate(req, { experimentId: 1, allocation: 20 })).rejects.toMatchObject({ status: 409, code: 'paused' })
  vi.setSystemTime(new Date(resumedAt))
  expect(await resumeExperiment(req, 1)).toMatchObject({
    revision: 10, doc: { status: 'running', pausedAt: null, pausedBy: null, pauseReason: null, phase: 1, seed: 'original|', layerSlices: [4, 7] },
  })
  expect(phase.pauses).toEqual([{ from: pausedAt, to: resumedAt, by: '73', reason: 'Approval' }])
  expect(experiment.claimFrom).toBe(startedAt)
})

test('Pause refuses rollout rounds', async () => {
  const { req, experiment } = fixture('rollout')
  experiment.status = 'decided'
  await expect(pauseExperiment(req, 1, {})).rejects.toMatchObject({ code: 'not-pausable', status: 409 })
})

test('Pause, Stop and Decide refuse a future round', async () => {
  const { req, experiment, options } = fixture()
  experiment.startedAt = resumedAt
  for (const attempt of [
    () => pauseExperiment(req, 1, {}),
    () => stop(req, { experimentId: 1 }),
    () => decide(req, { experimentId: 1, winnerArm: 'control' }),
    () => allocate(req, { experimentId: 1, allocation: 20 }),
    () => addMetric(req, { experimentId: 1, metric: 2, role: 'secondary', options }),
  ]) await expect(attempt()).rejects.toMatchObject({ code: 'not-live', status: 409 })
})

test.each(['stop', 'decide', 'resume'] as const)('%s ends a paused round at its effective end', async action => {
  const { req, experiment, phase } = fixture()
  await pauseExperiment(req, 1, {})
  vi.setSystemTime(new Date('2026-12-04T17:00:00.000Z'))
  if (action === 'stop') await stop(req, { experimentId: 1 })
  else if (action === 'decide') await decide(req, { experimentId: 1, winnerArm: 'control', note: 'Finish', confirmation: 'Original' })
  else await resumeExperiment(req, 1)
  expect(experiment.status).toBe(action === 'decide' ? 'decided' : 'stopped')
  expect(phase.endedAt).toBe(action === 'resume' ? endAt : pausedAt)
})

test('Reschedule checks the new claim before writing and audits shortening and clearing', async () => {
  const { req, payload, experiment, phase } = fixture()
  await expect(rescheduleExperiment(req, 1, { endAt: pausedAt })).rejects.toMatchObject({ code: 'reschedule-past', status: 422 })
  const first = await rescheduleExperiment(req, 1, { endAt: resumedAt })
  expect(first).toMatchObject({ revision: 9, doc: { claimTo: resumedAt, schedule: { endAt: resumedAt, timeZone: 'UTC' } } })
  payload.documents['xp-experiments']!.push({ id: 2, name: 'Next promotion', status: 'running', layer: 3, layerSlices: [4], claimFrom: resumedAt })
  await expect(rescheduleExperiment(req, 1, { endAt: null })).rejects.toMatchObject({ code: 'occupied-in-range', detail: { otherTestId: 2 } })
  expect(experiment.claimTo).toBe(resumedAt)
  payload.documents['xp-experiments']!.pop()
  await pauseExperiment(req, 1, {})
  await rescheduleExperiment(req, 1, { endAt: null })
  expect(experiment).toMatchObject({ status: 'paused', claimTo: null, schedule: { endAt: null, timeZone: 'UTC' } })
  expect(phase).toMatchObject({ schedule: { timeZone: 'UTC' }, scheduleChanges: [
    { at: pausedAt, from: endAt, to: resumedAt, by: '73' }, { at: pausedAt, from: resumedAt, to: null, by: '73' },
  ] })
  expect(phase.schedule).not.toHaveProperty('endAt')
})

test.each(['future', 'started', 'exposed'] as const)('Cancel schedule handles a %s round', async state => {
  const { req, experiment, phase, payload, executor } = fixture()
  if (state !== 'started') experiment.startedAt = phase.startedAt = resumedAt
  if (state === 'exposed') {
    const query = executor.query
    executor.query = async <R>(text: string, params?: unknown[]) => text.includes('FROM "xp_events"')
      ? { rows: [{ found: true }] as R[], rowCount: 1 }
      : query<R>(text, params)
  }
  if (state === 'future') {
    expect(await cancelSchedule(req, 1)).toMatchObject({
      revision: 9, doc: { status: 'draft', phase: 0, seed: null, startedAt: null, stoppedAt: null,
        claimFrom: null, claimTo: null, layerSlices: [], pausedAt: null, pausedBy: null, pauseReason: null },
    })
    expect(payload.documents['xp-phases']).toEqual([])
  } else {
    await expect(cancelSchedule(req, 1)).rejects.toMatchObject({ code: 'schedule-started', status: 409 })
    expect(payload.documents['xp-phases']).toHaveLength(1)
  }
})

test('Cancel schedule restores the latest remaining round inside the transition', async () => {
  const { req, experiment, phase, payload } = fixture()
  Object.assign(experiment, { phase: 4, startedAt: resumedAt, seed: 'scheduled|' })
  Object.assign(phase, { phase: 4, startedAt: resumedAt, seed: 'scheduled|' })
  const stopped = { ...phase, id: 7, phase: 3, seed: 'last-stopped|', startedAt, endedAt: pausedAt }
  const older = { ...stopped, id: 6, phase: 1, seed: 'older|' }
  payload.documents['xp-phases']!.push(stopped, older)

  expect(await cancelSchedule(req, 1, { phase: 4 })).toMatchObject({
    revision: 9, doc: { status: 'stopped', phase: 3, seed: stopped.seed, startedAt, stoppedAt: pausedAt,
      claimFrom: null, claimTo: null, layerSlices: [], pausedAt: null, pausedBy: null, pauseReason: null },
  })
  expect(payload.documents['xp-phases']).toEqual([stopped, older])
  const historyRead = payload.calls.findIndex(call => call.method === 'find' && call.args.sort === '-phase')
  expect(historyRead).toBeGreaterThan(payload.calls.findIndex(call => call.method === 'delete'))
  expect(payload.calls[historyRead]?.args).toMatchObject({ collection: 'xp-phases', req, overrideAccess: true,
    where: { experiment: { equals: 1 } }, limit: 1 })
})

test.each(['resume', 'reschedule'] as const)('%s rechecks expiry after waiting for its claim', async action => {
  const { req, experiment, phase, executor } = fixture()
  if (action === 'resume') await pauseExperiment(req, 1, {})
  const query = executor.query
  executor.query = async (sql, params) => {
    if (sql.includes(' AS slices,')) vi.setSystemTime(new Date(endAt))
    return query(sql, params)
  }
  if (action === 'resume') {
    expect(await resumeExperiment(req, 1)).toMatchObject({ doc: { status: 'stopped' } })
    expect(phase.endedAt).toBe(endAt)
  } else {
    await expect(rescheduleExperiment(req, 1, { endAt: resumedAt })).rejects.toMatchObject({ code: 'reschedule-past', status: 422 })
    expect(experiment.claimTo).toBe(endAt)
  }
})
