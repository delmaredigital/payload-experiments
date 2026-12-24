import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const changelog = readFileSync(new URL('../../../../CHANGELOG.md', import.meta.url), 'utf8')
test('workspace Unreleased precedes the Payload 4 release', () => {
  // The newest Payload 4 release follows Unreleased, whatever its -next.N.
  const sections = changelog.match(/^## \[[^\]]+\]/gm)
  expect(sections?.[0]).toBe('## [Unreleased]')
  expect(sections?.[1]).toMatch(/^## \[0\.20\.0-next\.\d+\]$/)
})
test('Payload 4 migration note distinguishes unchanged plugin tables from host and core DDL', () => {
  const note = changelog.split('## [0.20.0-next.0]')[1]!.split('\n## [')[0]!
  expect(note).toContain('(`xp_*`, `_xp_experiments_v*`, `enum_xp_*`, `enum__xp_*`) are unchanged from 0.2.x; any plugin DDL in your migration is unexpected')
  expect(note).toContain('Payload core 4 and v4\'s default authorship and versions on the host\'s own collections')
  for (const token of ['--xp-accent', '--color-border-selected', '--xp-version-fifth', '--color-bg-component']) expect(note).toContain(token)
  expect(note).toContain("`validate` access operation explicitly with the same policy as `update`")
})
