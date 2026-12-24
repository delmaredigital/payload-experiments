import { createHmac } from 'node:crypto'
import type { Config } from 'payload'
import { afterEach, expect, test, vi } from 'vitest'
import { createExperimentsPlugin } from '../../src/plugin.js'
import { ROUTES } from '../../src/endpoints/index.js'
import type { ExperimentsAccess, ExperimentsPluginOptions } from '../../src/types/contracts.js'
import { fakeReq } from '../_fakes/req.js'
import { sampleOptions } from '../collections/fixtures.js'

// Independent inventory: adding a registered endpoint without classifying it fails.
const routes = [
  ['get', '/xp/manifest', 'manifestKey'],
  ['post', '/xp/events', 'browserEvents'],
  ['post', '/xp/experiments/:id/build-cohorts', 'manage'],
  ['post', '/xp/experiments/:id/start', 'manage'],
  ['post', '/xp/experiments/:id/allocate', 'manage'],
  ['post', '/xp/experiments/:id/add-metric', 'manage'],
  ['post', '/xp/experiments/:id/stop', 'manage'],
  ['post', '/xp/experiments/:id/pause', 'manage'],
  ['post', '/xp/experiments/:id/resume', 'manage'],
  ['post', '/xp/experiments/:id/reschedule', 'manage'],
  ['post', '/xp/experiments/:id/cancel-schedule', 'manage'],
  ['post', '/xp/experiments/:id/decide', 'manage'],
  ['post', '/xp/experiments/:id/release-holdout', 'manage'],
  ['post', '/xp/experiments/:id/release-pages', 'manage'],
  ['post', '/xp/experiments/:id/make-content', 'manage'],
  ['post', '/xp/experiments/:id/content-report/dismiss', 'manage'],
  ['post', '/xp/experiments/:id/content-report/restore', 'manage'],
  ['post', '/xp/experiments/:id/archive', 'manage'],
  ['get', '/xp/experiments/:id/delete-impact', 'manage'],
  ['get', '/xp/experiments/:id/preflight', 'manage'],
  ['get', '/xp/experiments/:id/version', 'manage'],
  ['get', '/xp/experiments/:id/preview-token', 'manage'],
  ['get', '/xp/experiments/:id/results', 'readResults'],
  ['post', '/xp/experiments/:id/recompute', 'manage'],
  ['get', '/xp/experiments/summary', 'readResults'],
  ['get', '/xp/experiments/paused-by', 'manage'],
  ['post', '/xp/blocks/wrap', 'manage'],
  ['get', '/xp/experiments/:id/click-keys', 'manage'],
  ['get', '/xp/pages', 'manage'], ['get', '/xp/cohort-sources', 'manage'], ['get', '/xp/experiments/:id/duplicate-original', 'manage'], ['post', '/xp/experiments/:id/duplicate-original', 'manage'],
  ['post', '/xp/placements/status', 'manage'],
  ['get', '/xp/editor-surface', 'surface'],
] as const

async function endpoints(value: unknown = true, results?: ExperimentsAccess) {
  const options: ExperimentsPluginOptions = sampleOptions()
  options.access.manage = vi.fn(async () => value) as ExperimentsAccess
  options.access.readResults = results
  const config = await createExperimentsPlugin(options)({ secret: 'test', db: {} as Config['db'] })
  return { options, endpoints: config.endpoints! }
}
afterEach(() => vi.restoreAllMocks())

test('every endpoint registered by the plugin appears exactly once in the inventory', async () => {
  const config = await endpoints()
  expect(config.endpoints.map(({ method, path }) => [method, path])).toEqual(routes.map(([method, path]) => [method, path]))
  expect(ROUTES.map(({ method, path, access }) => [method, path, access])).toEqual(routes)
})

// A sentinel handler proves the access wrapper let the request through, whatever the
// owning lane's handler does once implemented (this test must not lag later lanes).
const REACHED = 299
function reachHandler(path: string, method?: string) {
  const route = ROUTES.find(route => route.path === path && (method === undefined || route.method === method))!
  return vi.spyOn(route, 'handler').mockImplementation(async () => Response.json({ reached: true }, { status: REACHED }))
}

for (const [method, path, access] of routes) {
  if (access === 'manage' || access === 'readResults' || access === 'surface') {
    test(`${method} ${path}: anonymous 401, learner and truthy access 403, true reaches the handler`, async () => {
      reachHandler(path, method)
      for (const value of [false, 'yes', {}, true]) {
        const config = await endpoints(value)
        const endpoint = config.endpoints.find(endpoint => endpoint.path === path && endpoint.method === method)!
        const anonymous = await endpoint.handler(fakeReq())
        expect(anonymous.status).toBe(401)
        expect(config.options.access.manage).not.toHaveBeenCalled()
        const response = await endpoint.handler(fakeReq({ user: { id: 'learner' } }))
        expect(response.status).toBe(value === true ? REACHED : 403)
        if (value !== true) expect(await response.json()).toMatchObject({ errors: [{ code: 'forbidden' }] })
      }
    })
  } else if (access === 'manifestKey') {
    test(`${method} ${path}: requires the manifest credential regardless of user role`, async () => {
      reachHandler(path, method)
      const config = await endpoints('yes')
      const endpoint = config.endpoints.find(endpoint => endpoint.path === path && endpoint.method === method)!
      expect((await endpoint.handler(fakeReq())).status).toBe(401)
      expect((await endpoint.handler(fakeReq({ user: { id: 'learner' } }))).status).toBe(401)
      const key = createHmac('sha256', config.options.runtime.proxyRuntime.secrets[0]!).update('xp:manifest-key').digest('hex')
      expect((await endpoint.handler(fakeReq({ headers: { 'x-xp-manifest-key': key } }))).status).toBe(REACHED)
      expect(config.options.access.manage).not.toHaveBeenCalled()
    })
  } else {
    test(`${method} ${path}: requires a verified visitor cookie or signed-in user`, async () => {
      const config = await endpoints('yes')
      const endpoint = config.endpoints.find(endpoint => endpoint.path === path && endpoint.method === method)!
      expect((await endpoint.handler(fakeReq())).status).toBe(401)
      expect((await endpoint.handler(fakeReq({ headers: { cookie: 'xp=unsigned' } }))).status).toBe(401)
      expect((await endpoint.handler(fakeReq({ user: { id: 'learner' }, body: '{"events":[]}' }))).status).toBe(202)
      expect(config.options.access.manage).not.toHaveBeenCalled()
    })
  }
}

test('manage and readResults routes enforce their distinct declared access levels', async () => {
  for (const [method, path, access] of routes) if (access === 'readResults' || access === 'manage') reachHandler(path, method)
  const config = await endpoints(false, () => true)
  for (const [method, path, access] of routes) {
    if (access !== 'readResults' && access !== 'manage') continue
    const endpoint = config.endpoints.find(endpoint => endpoint.path === path && endpoint.method === method)!
    expect((await endpoint.handler(fakeReq({ user: { id: 'reader' } }))).status, `${method} ${path}`).toBe(access === 'manage' ? 403 : REACHED)
  }
  expect(config.options.access.manage).toHaveBeenCalledTimes(routes.filter(([, , access]) => access === 'manage').length)
})

test('page path lookup stays manager-only when readResults is granted', async () => {
  const handler = reachHandler('/xp/pages')
  const config = await endpoints(false, () => true)
  const endpoint = config.endpoints.find(endpoint => endpoint.path === '/xp/pages')!
  expect((await endpoint.handler(fakeReq({ user: { id: 'reader' }, url: 'https://host/api/xp/pages?collection=pages&path=%2Flanding' }))).status).toBe(403)
  expect(handler).not.toHaveBeenCalled()
})
