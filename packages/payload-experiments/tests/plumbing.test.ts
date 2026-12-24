import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const entries = [
  ['.', 'index'],
  ['./runtime/proxy', 'runtimeProxy'],
  ['./runtime/server', 'runtimeServer'],
  ['./proxy', 'proxy'],
  ['./rsc', 'rsc'],
  ['./blocks', 'blocks'],
  ['./client', 'client'],
  ['./admin/client', 'adminClient'],
  ['./admin/rsc', 'adminRsc'],
  ['./puck', 'puck'],
  ['./puck/editor', 'puckEditor'],
] as const

describe('plugin package plumbing', () => {
  test('declares all eleven JavaScript entries plus the three public stylesheets and package.json', () => {
    expect(Object.keys(manifest.exports)).toEqual([...entries.map(([entry]) => entry), './puck/editor.css', './admin/theme.css', './admin/ui.css', './package.json'])
    expect(manifest.exports['./puck/editor.css']).toBe('./dist/puck/editor/editor.css')
    expect(manifest.exports['./admin/theme.css']).toBe('./dist/admin/theme.css')
    expect(manifest.exports['./admin/ui.css']).toBe('./dist/ui/ui.css')
    expect(manifest.exports['./package.json']).toBe('./package.json')
  })

  test.each(entries)('%s preserves the barrel name when swc strips the leading path', (entry, name) => {
    expect(Object.keys(manifest.exports[entry])).toEqual([
      '@delmaredigital/source',
      'types',
      'import',
      'default',
    ])
    expect(manifest.exports[entry]).toEqual({
      '@delmaredigital/source': `./src/exports/${name}.ts`,
      types: `./dist/exports/${name}.d.ts`,
      import: `./dist/exports/${name}.js`,
      default: `./dist/exports/${name}.js`,
    })
  })

  test('points main and types at the root barrel', () => {
    expect(manifest.main).toBe('./dist/exports/index.js')
    expect(manifest.types).toBe('./dist/exports/index.d.ts')
  })

  test('requires the Postgres adapter and driver as peers', () => {
    for (const name of ['payload', '@payloadcms/db-postgres', '@payloadcms/next', '@payloadcms/ui'] as const) {
      expect(manifest.peerDependencies[name]).toBe('>=4.0.0-beta.15 <4.0.0-canary.0 || >=4.0.0-rc.0 <5')
      expect(manifest.devDependencies[name]).toBe('4.0.0-beta.15')
    }
    expect(manifest.engines.node).toBe('^24.22.3 || >=26.13.1')
    expect(manifest.peerDependencies.pg).toBe('>=8.13.0 <9')
  })
})
