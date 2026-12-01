import { commitTransaction, createLocalReq, initTransaction, killTransaction, type PayloadRequest } from 'payload'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { txExecutor, type Executor } from '../src/db/executor.js'
import * as locks from '../src/db/locks.js'
import { startExperiment } from '../src/exports/rsc.js'
import { withTransition } from '../src/transitions/kernel.js'
import type { DocId } from '../src/types/contracts.js'
import { createIntegrationHarness } from './harness.js'

let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let metricId: DocId
let manager: NonNullable<PayloadRequest['user']>
beforeAll(async () => {
  harness = await createIntegrationHarness({
    transactionOptions: { isolationLevel: 'repeatable read' },
    collections: [{ slug: 'isolation-pages', fields: [{ name: 'path', type: 'text' }] }],
    pages: { collections: [{
      slug: 'isolation-pages', pathOf: doc => typeof doc.path === 'string' ? doc.path : null, findByPath: async () => null,
    }] },
  })
  const user = await harness.payload.create({ collection: 'users', overrideAccess: true,
    data: { email: 'isolation-manager@example.test', password: 'integration-only-password' } })
  manager = { ...user, collection: 'users' }
  const metric = await harness.payload.create({ collection: 'xp-metrics', overrideAccess: true, data: {
    name: 'Isolation goal', slug: 'isolation-goal', source: 'events:signup', direction: 'increase',
  } })
  metricId = metric.id
})
afterAll(async () => { await harness?.teardown() })

async function withReadCommitted<T>(work: (req: PayloadRequest) => Promise<T>) {
  const { payload } = harness
  const req = await createLocalReq({}, payload)
  req.transactionID = (await payload.db.beginTransaction({ isolationLevel: 'read committed' }))!
  try {
    const result = await work(req)
    await commitTransaction(req)
    return result
  } finally {
    await killTransaction(req)
  }
}

async function draft(slug: string, req?: PayloadRequest) {
  return harness.payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: slug, slug, kind: 'code', unitType: 'visitor', exposurePolicy: 'manual', allocation: 100,
    arms: [
      { key: 'control', label: 'Original', kind: 'control', weight: 50 },
      { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50 },
    ],
    metrics: { primary: metricId }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
}

async function isolation(exec: Executor) {
  const { rows } = await exec.query<{ transaction_isolation: string }>('SHOW transaction_isolation')
  return rows[0]?.transaction_isolation
}

async function observeWait(blocker: number, pending: Promise<unknown>) {
  let finished = false
  void pending.then(() => { finished = true }, () => { finished = true })
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const { rows } = await harness.pool.query<{ waiting: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted AND $1 = ANY(pg_blocking_pids(pid))
      ) AS waiting`, [blocker])
    if (rows[0]?.waiting) return
    if (finished) throw new Error('Second operation finished without waiting for the experiment lock')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('Second operation did not wait for the experiment lock')
}

function deleteTest(id: DocId, req: PayloadRequest, bulk: boolean) {
  const { payload } = harness
  return bulk
    ? payload.delete({ collection: 'xp-experiments', req, overrideAccess: false, where: { id: { equals: id } } })
    : payload.delete({ collection: 'xp-experiments', req, overrideAccess: false, id })
}

test.each(['stop', 'delete by ID', 'bulk delete'] as const)('system Start serializes with %s under a Repeatable Read host default', async action => {
  const { payload } = harness
  const experiment = await withReadCommitted(req => draft(`isolation-${action.replaceAll(' ', '-')}`, req))
  const { id } = experiment
  expect(typeof id).toBe(process.env.XP_IT_ID_TYPE === 'uuid' ? 'string' : 'number')
  const alias = typeof id === 'string' ? id.toUpperCase() : `00${id}`
  const req = await createLocalReq({ user: manager, req: { routeParams: { id: alias } } }, payload)
  const bulk = action === 'bulk delete'
  const lock = locks.lockTransitionScope
  let locked!: (pid: number) => void
  let release!: () => void
  const blocker = new Promise<number>(resolve => { locked = resolve })
  const proceed = new Promise<void>(resolve => { release = resolve })
  const pause = vi.spyOn(locks, 'lockTransitionScope').mockImplementationOnce(async (exec, scope) => {
    await lock(exec, scope)
    expect(await isolation(exec)).toBe('read committed')
    const { rows } = await exec.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    locked(rows[0]!.pid)
    await proceed
  })
  const start = startExperiment(payload, { experiment: { id }, onlyIfNeverStarted: true })
  let pending: Promise<unknown> | undefined
  try {
    const pid = await Promise.race([blocker, start.then(() => { throw new Error('Start finished before taking the experiment lock') })])
    if (action === 'stop') {
      const route = payload.config.endpoints.find(route => route.path === '/xp/experiments/:id/stop')!
      const stopped = Promise.resolve(route.handler(req)).then(async response => {
        expect(response.status).toBe(200)
        return response.json()
      })
      pending = stopped
      await observeWait(pid, stopped)
      release()
      const started = await start
      expect(started).toMatchObject({ status: 'started', phase: 1 })
      if (started.status !== 'started') throw new Error('Expected Start to succeed')
      expect(await stopped).toMatchObject({ doc: { status: 'stopped', phase: 1 }, revision: started.revision + 1 })
      await expect(startExperiment(payload, { experiment: { id }, onlyIfNeverStarted: true })).resolves.toMatchObject({
        status: 'refused', code: 'first-start-only', detail: { status: 'stopped', phase: 1 },
      })
    } else {
      req.transactionID = (await payload.db.beginTransaction({ isolationLevel: 'read committed' }))!
      const deleting = deleteTest(alias, req, bulk)
      pending = deleting
      await observeWait(pid, deleting)
      release()
      await expect(start).resolves.toMatchObject({ status: 'started', phase: 1 })
      if (bulk) {
        await expect(deleting).resolves.toEqual({ docs: [], errors: [] })
        await commitTransaction(req)
      } else await expect(deleting).rejects.toMatchObject({ code: 'invalid-status' })
    }
    await expect(payload.findByID({ collection: 'xp-experiments', id, overrideAccess: true })).resolves.toMatchObject({
      status: action === 'stop' ? 'stopped' : 'running', phase: 1,
    })
    const { docs } = await payload.find({ collection: 'xp-phases', overrideAccess: true, where: { experiment: { equals: id } } })
    expect(docs).toHaveLength(1)
    if (action === 'stop') expect(docs[0]?.endedAt).toEqual(expect.any(String))
  } finally {
    release()
    await Promise.allSettled([start, pending])
    pause.mockRestore()
    await killTransaction(req)
  }
})

test('host transactions keep Repeatable Read and borrowed transitions and deletes refuse it', async () => {
  const { payload } = harness
  const { id } = await withReadCommitted(req => draft('repeatable-read-refusals', req))
  const req = await createLocalReq({}, payload)
  await initTransaction(req)
  try {
    expect(await isolation(txExecutor(req))).toBe('repeatable read')
    const write = vi.fn()
    await expect(withTransition(req, { experimentId: id }, write)).rejects.toThrow('READ COMMITTED')
    expect(write).not.toHaveBeenCalled()
    expect(req.transactionID).toBeUndefined()
    await expect(deleteTest(id, req, false)).rejects.toThrow('READ COMMITTED')
    await expect(deleteTest(id, req, true)).rejects.toThrow('READ COMMITTED')
    await expect(payload.findByID({ collection: 'xp-experiments', id, overrideAccess: true })).resolves.toMatchObject({ status: 'draft' })
  } finally {
    await killTransaction(req)
  }
})

test('placement, goal and slug guards refuse Repeatable Read before changing data', async () => {
  const { payload } = harness
  const page = await withReadCommitted(req => payload.create({ collection: 'isolation-pages', req, overrideAccess: true, data: { path: '/original' } }))
  await expect(payload.update({ collection: 'isolation-pages', id: page.id, overrideAccess: true,
    data: { path: '/changed' } })).rejects.toThrow('READ COMMITTED')
  await expect(payload.delete({ collection: 'isolation-pages', id: page.id, overrideAccess: true })).rejects.toThrow('READ COMMITTED')
  await expect(payload.findByID({ collection: 'isolation-pages', id: page.id, overrideAccess: true })).resolves.toMatchObject({ path: '/original' })
  await expect(payload.update({ collection: 'xp-metrics', id: metricId, overrideAccess: true, data: { slug: 'changed' } })).rejects.toThrow('READ COMMITTED')
  await expect(payload.delete({ collection: 'xp-metrics', id: metricId, overrideAccess: true })).rejects.toThrow('READ COMMITTED')
  await expect(payload.findByID({ collection: 'xp-metrics', id: metricId, overrideAccess: true })).resolves.toMatchObject({ slug: 'isolation-goal' })
  await expect(draft('repeatable-read-draft')).rejects.toThrow('READ COMMITTED')
})
