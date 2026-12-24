import type { Config } from 'payload'
import { expect, test } from 'vitest'
import { buildCollections } from '../../src/collections/index.js'
import { createExperimentsPlugin } from '../../src/plugin.js'
import { sampleOptions } from './fixtures.js'

const options = sampleOptions()
const { collections, globals } = buildCollections(options)
const pluginConfigs = [...collections, ...globals]

test.each(pluginConfigs)('$slug states its versions setting explicitly', config => {
  expect(Object.prototype.hasOwnProperty.call(config, 'versions')).toBe(true)
  // Tests keep their version history (spec; Restore goes through the lock hook); everything else opts out.
  expect(config.versions).toEqual(config.slug === 'xp-experiments' ? { drafts: false, maxPerDoc: 50 } : false)
  expect(config.authorship).toBe(false)
})

test.each([false, true])('the versions gate covers every collection and global the plugin adds (puck %s)', async puck => {
  const pluginOptions = sampleOptions()
  if (puck) pluginOptions.puck = { enabled: true, collections: ['pages'] }
  const config = await createExperimentsPlugin(pluginOptions)({
    secret: 'test', db: {} as Config['db'],
    collections: [{ slug: 'pages', fields: [] }],
    globals: [{ slug: 'settings', fields: [] }],
  })
  // Everything the plugin adds, whatever its slug: the built config minus the host's own entries.
  const added = [...config.collections!.filter(c => c.slug !== 'pages'), ...config.globals!.filter(g => g.slug !== 'settings')]
  expect(added.map(entry => entry.slug).sort()).toEqual(pluginConfigs.map(entry => entry.slug).sort())
  for (const entry of added) {
    expect(Object.prototype.hasOwnProperty.call(entry, 'versions'), entry.slug).toBe(true)
    expect(entry.versions, entry.slug).toEqual(entry.slug === 'xp-experiments' ? { drafts: false, maxPerDoc: 50 } : false)
  }
  expect(config.collections!.find(c => c.slug === 'pages')).not.toHaveProperty('versions')
})

// buildConfig calls sanitizeConfig (payload/dist/config/build.js:44). Collection
// sanitization deletes disabled versions (collections/config/sanitize.js:278);
// globals preserve false (globals/config/sanitize.js:115). No generator or DB.
test('the sanitized schema config disables versions on every plugin collection and global except Tests', async () => {
  const { default: configPromise } = await import('../_fixtures/schema/config.js')
  const config = await configPromise
  const collections = config.collections.filter(entry => entry.slug.startsWith('xp-'))
  const globals = config.globals.filter(entry => entry.slug.startsWith('xp-'))
  expect([...collections, ...globals].map(entry => entry.slug).sort()).toEqual(pluginConfigs.map(entry => entry.slug).sort())
  for (const entry of [...collections, ...globals]) {
    if (entry.slug === 'xp-experiments') expect(entry.versions, entry.slug).toMatchObject({ drafts: false, maxPerDoc: 50 })
    else expect(entry.versions, entry.slug).toBeFalsy()
    expect(entry.authorship, entry.slug).toEqual({ createdBy: false, updatedBy: false })
    expect(entry.fields.some(field => 'name' in field && ['createdBy', 'updatedBy'].includes(field.name)), entry.slug).toBe(false)
  }
})
