import { expect, test } from 'vitest'
import { handlePages } from '../../src/endpoints/pages.js'
import { fakePayload } from '../_fakes/payload.js'
import { fakeReq } from '../_fakes/req.js'
import { sampleOptions } from '../collections/fixtures.js'

test('new-test choices pass already-localized Local API documents through unchanged', async () => {
  const options = sampleOptions(); options.flagPoints = []; options.access.manage = () => true
  options.puck = { enabled: true, collections: ['pages'] }
  options.blocks = { collections: [{ slug: 'pages', field: 'layout', appliesTo: doc => { expect(doc.title).toBe('French page'); return true } }] }
  const payload = fakePayload({ config: { custom: { xp: options }, routes: { api: '/api', admin: '/admin' }, admin: { user: 'users' },
    localization: { defaultLocale: 'en', localeCodes: ['en', 'fr'], locales: [{ code: 'en' }, { code: 'fr' }] },
    collections: [{ slug: 'pages', labels: { plural: 'Pages' }, admin: { useAsTitle: 'title' }, fields: [{ name: 'title', type: 'text', localized: true }] }] },
    collections: { pages: [{ id: 1, title: 'French page' }] } })
  const req = fakeReq({ payload, user: { id: 1 }, url: 'https://host/api/xp/pages?collection=pages&mode=block&locale=fr' }); req.locale = 'fr'
  const response = await handlePages(req, { options })
  expect(await response.json()).toMatchObject({ docs: [{ id: 1, title: 'French page', editor: 'blocks' }] })
})
