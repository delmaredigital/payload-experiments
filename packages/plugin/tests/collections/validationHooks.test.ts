import { expect, test, vi } from 'vitest'
import { createDefaults } from '../../src/collections/experiments/createDefaults.js'
import { flagControlParams } from '../../src/collections/experiments/flagControlParams.js'
import { lockHook } from '../../src/collections/experiments/lockHook.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'
import { invoke } from './fixtures.js'

function setup() {
  const findGlobal = vi.fn(async () => ({ flagDefaults: { card: { params: { text: 'Shipped' } } } }))
  const payload = fakePayload({ config: { custom: { xp: {
    access: { manage: () => true, admin: () => false },
    flagPoints: [{ id: 'card', defaultParams: { text: 'Default' } }],
  } } }, overrides: { findGlobal } })
  return { payload, req: fakeReq({ payload }), findGlobal }
}
const arms = () => [
  { key: 'control', kind: 'control', weight: 50, params: { text: 'Tampered' } },
  { key: 'variantA', kind: 'variant', weight: 50, params: { text: 'Variant' } },
]
const hooks = [createDefaults, flagControlParams, lockHook]

test('block validate derives the same slots as create', async () => {
  const { req } = setup()
  const data = { kind: 'block', arms: arms() }
  const result = await invoke(lockHook, { data, originalDoc: {}, operation: 'validate', req })
  expect(result.arms.map((arm: { slot: string }) => arm.slot)).toEqual(['control', 'variantA'])
})

test.each(hooks)('%s handles create-validate exactly like create, without writes', async hook => {
  const { payload, req } = setup()
  const data = { kind: 'flag', flagPoint: 'card', status: 'running', phase: 12, arms: arms() }
  const expected = await invoke(hook, { data: structuredClone(data), originalDoc: {}, operation: 'create', req })
  const result = await invoke(hook, { data: structuredClone(data), originalDoc: {}, operation: 'validate', req })
  expect(result).toEqual(expected)
  expect(payload.calls).toEqual([])
  expect(payload.dbCalls).toEqual([])
})

test.each([undefined, null, {}])('create-validate supplies arms and duration with originalDoc %j', originalDoc => {
  const { payload, req } = setup()
  const result = invoke(createDefaults, { data: { kind: 'flag', arms: [] }, originalDoc, operation: 'validate', req })
  expect(result.arms.map((arm: { key: string }) => arm.key)).toEqual(['control', 'variantA'])
  expect(result.analysis).toEqual({ plannedDurationDays: 28 })
  expect(payload.calls).toEqual([])
})

test.each(hooks.flatMap(hook => ['draft', 'stopped', 'running', 'paused', 'decided', 'archived'].map(status => ({ hook, status }))))(
  '$hook handles $status update-validate exactly like update, without writes', async ({ hook, status }) => {
    const { payload, req } = setup()
    // Zero is also an existing id: never decide based on truthiness or incoming data.id.
    const originalDoc = { id: 0, kind: 'flag', status, flagPoint: 'card', phase: 3, arms: arms() }
    const data = hook === createDefaults ? { arms: [] } : hook === flagControlParams ? {} : { ...originalDoc }
    const expected = await invoke(hook, { data: structuredClone(data), originalDoc, operation: 'update', req })
    const result = await invoke(hook, { data: structuredClone(data), originalDoc, operation: 'validate', req })
    expect(result).toEqual(expected)
    expect(payload.calls).toEqual([])
    expect(payload.dbCalls).toEqual([])
  })

test('update-validate refuses a changed running field and create-validate retains admin restrictions', async () => {
  const { req, payload } = setup()
  await expect(invoke(lockHook, { data: { phase: 4 }, originalDoc: { id: 1, status: 'running', phase: 3 }, operation: 'validate', req }))
    .rejects.toMatchObject({ field: 'phase', status: 400 })
  await expect(invoke(lockHook, { data: { kind: 'code' }, originalDoc: {}, operation: 'validate', req }))
    .rejects.toMatchObject({ field: 'kind', status: 400 })
  expect(payload.calls).toEqual([])
})

test('create-validate lifecycle defaults before setting effective flag control params and locking', async () => {
  const { req, payload, findGlobal } = setup()
  let data = { kind: 'flag', flagPoint: 'card', status: 'running', phase: 8 }
  for (const hook of hooks) data = await invoke(hook, { data, originalDoc: {}, operation: 'validate', req })
  expect(data).toMatchObject({ status: 'draft', phase: 0, analysis: { plannedDurationDays: 28 }, arms: [
    { key: 'control', params: { text: 'Shipped' } }, { key: 'variantA' },
  ] })
  expect(findGlobal).toHaveBeenCalledExactlyOnceWith({ slug: 'xp-state', req, overrideAccess: true })
  expect(payload.calls).toEqual([])
  expect(payload.dbCalls).toEqual([])
})
