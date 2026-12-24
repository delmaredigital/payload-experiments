import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { expect, test } from 'vitest'
import { payloadUiMock } from './_helpers/payloadUiMock.js'

const require = createRequire(import.meta.url)
const parse = (file: string, source = readFileSync(file, 'utf8')) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
function exportsFrom(file: string) {
  const names = new Set<string>()
  for (const node of parse(file).statements) {
    if (!ts.isExportDeclaration(node)) continue
    // Fail explicitly if a later beta changes the export shape this gate scans.
    expect(node.exportClause && ts.isNamedExports(node.exportClause), file).toBe(true)
    if (node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const item of node.exportClause.elements) names.add(item.name.text)
    }
  }
  expect(names.size).toBeGreaterThan(0)
  return names
}
const entry = require.resolve('@payloadcms/ui')
const values = exportsFrom(entry)
const types = exportsFrom(join(dirname(entry), 'index.d.ts'))
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = join(directory, entry.name)
    return entry.isDirectory() ? sources(file) : /\.tsx?$/.test(file) ? [file] : []
  })
}
function importsFrom(file: string, source?: string) {
  return parse(file, source).statements.flatMap(node => {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier) || node.moduleSpecifier.text !== '@payloadcms/ui') return []
    const clause = node.importClause
    if (!clause) return []
    const names = clause.name ? [{ name: 'default', typeOnly: clause.isTypeOnly }] : []
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      names.push(...clause.namedBindings.elements.map(item => ({ name: (item.propertyName ?? item.name).text, typeOnly: clause.isTypeOnly || item.isTypeOnly })))
    }
    return names
  })
}

test('source UI imports exist in the installed public value and type exports', () => {
  const imports = sources(fileURLToPath(new URL('../../src/', import.meta.url))).flatMap(file => importsFrom(file).map(item => ({ ...item, file })))
  expect(imports.length).toBeGreaterThan(0)
  for (const item of imports) expect((item.typeOnly ? types : values).has(item.name), `${item.file}: ${item.name}`).toBe(true)
})

test('UI import scan includes declaration-level and inline types and imported aliases', () => {
  expect(importsFrom('example.ts', `import type { ButtonProps as Props } from '@payloadcms/ui';
    import { Button as Action, type SelectInputProps } from '@payloadcms/ui';`)).toEqual([
    { name: 'ButtonProps', typeOnly: true }, { name: 'Button', typeOnly: false }, { name: 'SelectInputProps', typeOnly: true },
  ])
})

test('UI mock exposes only installed public runtime exports', () => {
  for (const name of Object.keys(payloadUiMock())) expect(values.has(name), name).toBe(true)
})
