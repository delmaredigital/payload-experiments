import { requestState, trustedContext } from '../rsc/requestHarness.js'
import type { Data } from '@puckeditor/core'
import { expect, test, vi } from 'vitest'
import { getAssignments } from '../../src/server/getAssignments.js'
import { getFlagPoint } from '../../src/server/getFlagPoint.js'
import { resolveExperimentData } from '../../src/server/resolveExperimentData.js'
import { encodeAssignmentsHeader } from '../../src/runtime/header.js'
import { assign } from '../../src/runtime/assign.js'
import type { ActiveSpec } from '../../src/schedule/types.js'
import { experiment, manifest, runtime, secrets } from '../rsc/helpers.js'

const weekend: ActiveSpec = { tz: 'America/New_York', windows: [{ days: ['sat', 'sun'], from: '09:00', to: '21:00' }] }
const sunday = new Date('2026-12-06T20:00:00Z')
const monday = () => new Date('2026-12-07T20:00:00Z')
const data: Data = { root: { props: {} }, content: [{ type: 'ExperimentSlot', props: {
  id: 'slot', experiment: { id: 7, slug: 'hero' }, control: [], variantA: [],
} }] }

test.each(['render', 'viewport'] as const)('server recompute renders the Original without a %s exposure on Monday', async exposurePolicy => {
  const e = { ...experiment({ exposurePolicy }), active: weekend }
  const { rt } = runtime(manifest([e]))
  rt.proxyRuntime = { ...rt.proxyRuntime, now: monday }
  trustedContext()
  const result = resolveExperimentData(data, await getAssignments(rt))
  expect(result.data.content[0]?.props).toMatchObject({ xpArm: 'control', xpSlot: 'control' })
  expect(result.data.content[0]?.props).not.toHaveProperty('xpExpose')
  expect(result.rendered).toEqual([])
})

test('a signed assignment from the active window serves non-exposable control params after it closes', async () => {
  const flag = { ...experiment({ kind: 'flag', flagPoint: 'hero-point', exposurePolicy: 'manual' }), active: weekend }
  const m = manifest([flag])
  const { rt } = runtime(m)
  rt.proxyRuntime = { ...rt.proxyRuntime, now: monday }
  trustedContext()
  const active = assign(m, { visitorId: 'visitor' }, {}, { now: sunday.getTime() / 1000 })
  expect(active.bySlug.hero?.arm).toBe('variantA')
  requestState.headers.set('x-xp-assignments', encodeAssignmentsHeader(active, { secrets, manifest: m }))
  const point = await getFlagPoint(rt, 'hero-point')
  expect(point).toMatchObject({ arm: 'control', params: { text: 'original' }, exposable: false })
  vi.mocked(rt.getPayload).mockClear()
  await point.expose(point.arm)
  expect(rt.getPayload).not.toHaveBeenCalled()
})

test('an inactive test never overrides the active test on the same flag point', async () => {
  const flag = experiment({ kind: 'flag', flagPoint: 'hero-point', exposurePolicy: 'manual' })
  const inactive = { ...flag, id: 8, slug: 'weekend', active: weekend }
  const { rt } = runtime(manifest([flag, inactive]))
  rt.proxyRuntime = { ...rt.proxyRuntime, now: monday }
  trustedContext()
  expect(await getFlagPoint(rt, 'hero-point')).toMatchObject({
    arm: 'variantA', params: { text: 'winner' }, experiment: 'hero', exposable: true,
  })
})
