import { commitTransaction, killTransaction, type PayloadRequest } from 'payload'
import { createLocalReq } from '../src/payloadCompat.js'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { assertReadCommitted } from '../src/db/adapter.js'
import { txExecutor, type Executor } from '../src/db/executor.js'
import * as locks from '../src/db/locks.js'
import { startExperiment } from '../src/exports/rsc.js'
import { xpOptionsFromReq } from '../src/options/fromReq.js'
import { withTransition } from '../src/transitions/kernel.js'
import type { DocId } from '../src/types/contracts.js'
import { createIntegrationHarness } from './harness.js'

let harness: Awaited<ReturnType<typeof createIntegrationHarness>>
let metricId: DocId
let manager: NonNullable<PayloadRequest['user']>
const isolationMessage = 'Experiments requires PostgreSQL READ COMMITTED so it can see changes committed while waiting for locks. Set the Postgres adapter\'s transactionOptions.isolationLevel to "read committed" or remove the override.'
const publicIsolationError = { message: "The site's database settings don't allow this right now. Ask your developer to check the server log.", status: 500, isPublic: true }
beforeAll(async () => {
  harness = await createIntegrationHarness({
    collections: [{ slug: 'isolation-pages', fields: [{ name: 'path', type: 'text' }] }],
    pages: { collections: [{
      slug: 'isolation-pages', pathOf: doc => typeof doc.path === 'string' ? doc.path : null, findByPath: async () => null,
    }] },
  })
  const user = await harness.payload.create({ collection: 'users', overrideAccess: true,
    data: { email: 'isolation-manager@example.test', password: 'integration-only-password' } })
  manager = { ...user, collection: 'users' }
  const req = await createLocalReq({ user: manager }, harness.payload)
  xpOptionsFromReq(req).flagPoints![0]!.placements = async ({ arms }) => arms.map(arm => ({ arm, ok: true }))
  const metric = await harness.payload.create({ collection: 'xp-metrics', overrideAccess: true, data: {
    name: 'Isolation goal', slug: 'isolation-goal', source: 'events:signup', direction: 'increase',
  } })
  metricId = metric.id
})
afterAll(async () => { await harness?.teardown() })

async function withRepeatableRead<T>(work: (req: PayloadRequest) => Promise<T>) {
  const { payload } = harness
  const req = await createLocalReq({ user: manager }, payload)
  req.transactionID = (await payload.db.beginTransaction({ isolationLevel: 'repeatable read' }))!
  try {
    const result = await work(req)
    await commitTransaction(req)
    return result
  } finally {
    await killTransaction(req)
  }
}

async function draft(slug: string, req?: PayloadRequest, kind: 'code' | 'flag' = 'code') {
  return harness.payload.create({ collection: 'xp-experiments', req, overrideAccess: true, data: {
    name: slug, slug, kind, unitType: 'visitor', exposurePolicy: 'manual', allocation: 50,
    ...(kind === 'flag' ? { flagPoint: 'cta' } : {}),
    arms: [
      { key: 'control', label: 'Original', kind: 'control', weight: 50 },
      { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50,
        ...(kind === 'flag' ? { params: { title: 'Try it' } } : {}) },
    ],
    metrics: { primary: metricId }, analysis: { plannedDurationDays: 14, reachPerDay: 100 },
  } })
}

async function isolation(exec: Executor) {
  const { rows } = await exec.query<{ transaction_isolation: string }>('SHOW transaction_isolation')
  return rows[0]?.transaction_isolation
}

async function observeWait(blocker: number, experimentId: DocId, pending: Promise<unknown>) {
  let finished = false
  void pending.then(() => { finished = true }, () => { finished = true })
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const { rows } = await harness.pool.query<{ waiting: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted AND $1 = ANY(pg_blocking_pids(pid))
          AND classid = hashtext('xp:experiment')::oid AND objid = hashtext($2)::oid AND objsubid = 2
      ) AS waiting`, [blocker, String(experimentId)])
    if (rows[0]?.waiting) return
    if (finished) throw new Error('Second operation finished without waiting for the experiment lock')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('Second operation did not wait for the experiment lock')
}

function aliasOf(id: DocId): string {
  return typeof id === 'number' ? `00${id}` : id.toUpperCase()
}

async function transition(action: string, id: DocId, data = {}) {
  const { payload } = harness
  const route = payload.config.endpoints.find(route => route.path === `/xp/experiments/:id/${action}`)!
  const request = await createLocalReq({ user: manager, req: { routeParams: { id: String(id) }, data } }, payload)
  return route.handler(request)
}

async function deleteTest(id: DocId, req: PayloadRequest, bulk: boolean) {
  const { payload } = harness
  return bulk
    ? payload.delete({ collection: 'xp-experiments', req, overrideAccess: false, where: { id: { equals: id } } })
    : payload.delete({ collection: 'xp-experiments', req, overrideAccess: false, id })
}

test.each(['stop', 'delete by ID', 'bulk delete'] as const)('system Start serializes with aliased %s', async action => {
  const { payload } = harness
  const experiment = await draft(`isolation-${action.replaceAll(' ', '-')}`)
  const { id } = experiment
  expect(typeof id).toBe(process.env.XP_IT_ID_TYPE === 'uuid' ? 'string' : 'number')
  const alias = aliasOf(id)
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
      await observeWait(pid, id, stopped)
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
      await observeWait(pid, id, deleting)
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

const decision = { winnerArm: 'variantA', note: 'Ship this version', confirmation: 'Variant A' }
const entry = { collection: 'isolation-pages', id: 1 }

test.each([
  { action: 'archive', data: { mode: 'stopped' }, status: 'archived' },
  { action: 'decide', data: decision, status: 'decided' },
  { action: 'allocate', data: { allocation: 75 }, code: 'invalid-status' },
  { action: 'release-holdout', code: 'invalid-status' },
  { action: 'release-pages', code: 'invalid-status' },
  { action: 'content-report/restore', data: entry, code: 'not-decided' },
  { action: 'content-report/dismiss', data: entry, code: 'not-decided' },
  { action: 'add-metric', data: { role: 'secondary' }, code: 'invalid-status' },
  { action: 'make-content', code: 'invalid-status' },
])('aliased $action waits for Stop and then reads its committed status', async ({ action, data, status, code }) => {
  const { payload } = harness
  const { id } = await draft(`stop-before-${action.replaceAll('/', '-')}`)
  await expect(startExperiment(payload, { experiment: { id } })).resolves.toMatchObject({ status: 'started' })
  const stopReq = await createLocalReq({ user: manager, req: { routeParams: { id: String(id) }, data: {} } }, payload)
  stopReq.transactionID = (await payload.db.beginTransaction())!
  let pending: Promise<Response> | undefined
  try {
    const route = payload.config.endpoints.find(route => route.path === '/xp/experiments/:id/stop')!
    const stopped = await route.handler(stopReq)
    expect(stopped.status).toBe(200)
    expect(await stopped.json()).toMatchObject({ doc: { status: 'stopped' } })
    const { rows: [backend] } = await txExecutor(stopReq).query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    const body = action === 'add-metric' ? { ...data, metric: metricId } : data
    pending = transition(action, aliasOf(id), body)
    await observeWait(backend!.pid, id, pending)
    await commitTransaction(stopReq)
    const response = await pending
    expect(response.status).toBe(code ? 422 : 200)
    if (code) expect(await response.json()).toMatchObject({ errors: [{ code }] })
    else expect(await response.json()).toMatchObject({ doc: { id, status } })
  } finally {
    await killTransaction(stopReq)
    await Promise.allSettled([pending])
  }
})

test('aliased Decide excludes its own running flag test from occupancy', async () => {
  const { payload } = harness
  const { id } = await draft('decide-own-flag-point', undefined, 'flag')
  await expect(startExperiment(payload, { experiment: { id } })).resolves.toMatchObject({ status: 'started' })
  const response = await transition('decide', aliasOf(id), decision)
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ doc: { id, status: 'decided', decision: { winnerArm: 'variantA' } } })
})

test.each(['repeatable read', 'serializable'] as const)('startup refuses a %s adapter default', async isolationLevel => {
  await expect(createIntegrationHarness({ transactionOptions: { isolationLevel } })).rejects.toThrow(isolationMessage)
})

test('startup and borrowed transactions accept the PostgreSQL Read Uncommitted alias', async () => {
  const aliasHarness = await createIntegrationHarness({ transactionOptions: { isolationLevel: 'read uncommitted' } })
  const { payload } = aliasHarness
  try {
    const req = await createLocalReq({}, payload)
    req.transactionID = (await payload.db.beginTransaction())!
    try {
      expect(await isolation(txExecutor(req))).toBe('read uncommitted')
      await expect(assertReadCommitted(req)).resolves.toBeUndefined()
    } finally {
      await killTransaction(req)
    }
  } finally {
    await aliasHarness.teardown()
  }
})

test('borrowed transitions and deletes reject a per-call Repeatable Read transaction with a public error', async () => {
  const { payload } = harness
  const { id } = await draft('repeatable-read-refusals')
  await expect(withRepeatableRead(async req => {
    expect(await isolation(txExecutor(req))).toBe('repeatable read')
    const write = vi.fn()
    try { await withTransition(req, { experimentId: id }, write) }
    finally {
      expect(write).not.toHaveBeenCalled()
      expect(req.transactionID).toBeUndefined()
    }
  })).rejects.toMatchObject(publicIsolationError)
  for (const bulk of [false, true]) {
    await expect(withRepeatableRead(req => deleteTest(id, req, bulk))).rejects.toMatchObject(publicIsolationError)
  }
  await expect(payload.findByID({ collection: 'xp-experiments', id, overrideAccess: true })).resolves.toMatchObject({ status: 'draft' })
})

test('placement, goal and slug guards refuse Repeatable Read before changing data', async () => {
  const { payload } = harness
  const page = await payload.create({ collection: 'isolation-pages', overrideAccess: true, data: { path: '/original' } })
  await expect(withRepeatableRead(req => payload.update({ collection: 'isolation-pages', id: page.id, req, overrideAccess: true,
    data: { path: '/changed' } }))).rejects.toMatchObject(publicIsolationError)
  await expect(withRepeatableRead(req => payload.delete({ collection: 'isolation-pages', id: page.id, req, overrideAccess: true }))).rejects.toMatchObject(publicIsolationError)
  await expect(payload.findByID({ collection: 'isolation-pages', id: page.id, overrideAccess: true })).resolves.toMatchObject({ path: '/original' })
  await expect(withRepeatableRead(req => payload.update({ collection: 'xp-metrics', id: metricId, req, overrideAccess: true, data: { slug: 'changed' } }))).rejects.toMatchObject(publicIsolationError)
  await expect(withRepeatableRead(req => payload.delete({ collection: 'xp-metrics', id: metricId, req, overrideAccess: true }))).rejects.toMatchObject(publicIsolationError)
  await expect(payload.findByID({ collection: 'xp-metrics', id: metricId, overrideAccess: true })).resolves.toMatchObject({ slug: 'isolation-goal' })
  await expect(withRepeatableRead(req => draft('repeatable-read-draft', req))).rejects.toMatchObject(publicIsolationError)
})
