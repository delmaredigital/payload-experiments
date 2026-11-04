import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { ACCENT_REFERENCE_SURFACES } from '../../src/ui/accent.js'
import { generateEditorCss, resolvedTokens } from '../../../../scripts/generate-editor-css.mjs'
const source = new URL('../../src/', import.meta.url)
const declarations = (text: string): Record<string, string> => Object.fromEntries([...text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1]!, m[2]!.trim().replace(/\s+/g, ' ')]))
test('committed editor.css is byte-identical to the in-memory generator', () => {
  expect(readFileSync(new URL('puck/editor/editor.css', source), 'utf8')).toBe(generateEditorCss())
})
test.each(['light', 'dark'] as const)('every %s token equals theme.css resolved against reference Payload', mode => {
  const theme = readFileSync(new URL('admin/theme.css', source), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const split = theme.indexOf('[data-theme="dark"]')
  const tokens = { ...declarations(theme.slice(0, split)), ...(mode === 'dark' ? declarations(theme.slice(split)) : {}) }
  const resolved = resolvedTokens(mode)
  const css = readFileSync(new URL('puck/editor/editor.css', source), 'utf8')
  const blocks = [...css.matchAll(/\.xp-slot-root\s*\{([^}]+)\}/g)]
  const committed = declarations(blocks[mode === 'light' ? 0 : 1]![1]!)
  expect(Object.keys(committed).sort()).toEqual(Object.keys(tokens).sort())
  for (const name of Object.keys(tokens)) {
    expect(committed[name], name).toBe(resolved[name])
    expect(committed[name], name).not.toContain('var(')
  }
})

test('reference generation is pinned independently to Payload UI 4.0.0-beta.6 and known palette literals', () => {
  const require = createRequire(import.meta.url)
  const entry = require.resolve('@payloadcms/ui')
  const dist = entry.slice(0, entry.lastIndexOf('/dist/') + 5)
  const installed = JSON.parse(readFileSync(join(dirname(dist), 'package.json'), 'utf8')) as { version: string }
  expect(installed.version).toBe('4.0.0-beta.6')
  const css = readFileSync(new URL('puck/editor/editor.css', source), 'utf8')
  const blocks = [...css.matchAll(/\.xp-slot-root\s*\{([^}]+)\}/g)]
  const light = declarations(blocks[0]![1]!), dark = declarations(blocks[1]![1]!)
  // Independent anchors: do not derive these expected values from the parser.
  const hex = (value: string) => value.replace(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/, (_, ...channels: string[]) => '#' + channels.slice(0, 3).map(v => Number(v).toString(16).padStart(2, '0')).join(''))
  expect(hex(light['--xp-surface']!)).toBe('#ffffff')
  expect(hex(light['--xp-bg']!)).toBe('#f5f5f5')
  expect(hex(dark['--xp-bg']!)).toBe('#1e1e1e')
  expect(hex(dark['--xp-surface']!)).toBe('#2c2c2c')
  expect(ACCENT_REFERENCE_SURFACES).toEqual({ light: hex(light['--xp-surface']!), dark: hex(dark['--xp-surface']!) })
  expect(hex(light['--xp-text']!)).toBe('#1a1a1a')
  expect(hex(light['--xp-border-strong']!)).toBe('#cccccc')
  expect(hex(dark['--xp-border-strong']!)).toBe('#565656')
  expect(hex(dark['--xp-text-2']!)).toBe('#c0c0c0')
  expect(hex(light['--xp-accent-fg']!)).toBe('#eaeaea')
  expect(light['--xp-overlay']).toBe('rgba(0, 0, 0, 0.5)')
  expect(light['--xp-font']).toContain('Inter')
  expect(light['--xp-font']).not.toContain('var(')
})
