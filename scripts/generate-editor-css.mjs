import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const src = join(root, 'packages/payload-experiments/src')
const require = createRequire(join(src, 'options.ts'))
const entry = require.resolve('@payloadcms/ui')
const dist = entry.slice(0, entry.lastIndexOf('/dist/') + 5)
const declarations = source => Object.fromEntries([...source.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim().replace(/\s+/g, ' ')]))
function resolve(value, variables, stack = []) {
  const start = value.indexOf('var(')
  if (start < 0) return value
  let depth = 1, end = start + 4
  for (; end < value.length && depth; end++) {
    if (value[end] === '(') depth++
    if (value[end] === ')') depth--
  }
  if (depth) throw new Error('Unclosed CSS variable')
  const args = value.slice(start + 4, end - 1), comma = args.indexOf(',')
  const name = (comma < 0 ? args : args.slice(0, comma)).trim()
  const fallback = comma < 0 ? undefined : args.slice(comma + 1).trim()
  if (stack.includes(name)) throw new Error(`Cyclic CSS token ${[...stack, name].join(' -> ')}`)
  const replacement = variables[name] ?? fallback
  if (replacement === undefined) throw new Error(`Unresolved CSS token ${name}`)
  return value.slice(0, start) + resolve(replacement, variables, [...stack, name]) + resolve(value.slice(end), variables, stack)
}
/** Resolve installed v4 CSS defaults, excluding enhanced-contrast overrides. */
export function referencePalette(mode) {
  const rootDeclarations = file => {
    const css = readFileSync(join(dist, 'css', file), 'utf8')
    return declarations(css.match(/:root(?:,\s*:host)?\s*\{([^}]+)\}/)?.[1] ?? '')
  }
  const colors = readFileSync(join(dist, 'css/colors.css'), 'utf8')
  const split = colors.indexOf("[data-theme='dark']")
  const enhanced = colors.indexOf('html[data-enhanced-contrast]')
  if (split < 0 || enhanced < split) throw new Error('Payload palette selectors changed')
  return {
    ...rootDeclarations('color-ramps.css'), ...rootDeclarations('app.css'),
    ...rootDeclarations('theme.css'), ...rootDeclarations('typography.css'), ...rootDeclarations('spacing.css'),
    ...declarations(colors.slice(0, split)),
    ...(mode === 'dark' ? declarations(colors.slice(split, enhanced)) : {}),
  }
}
/** Flatten translucent colours over an opaque reference surface. */
function composite(value, background) {
  const channels = color => color.startsWith('#')
    ? (color.length === 4 ? [...color.slice(1)].map(v => parseInt(v + v, 16)) : color.slice(1).match(/../g).map(v => parseInt(v, 16)))
    : color.match(/[\d.]+/g).map(Number)
  return value.replace(/rgba\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\)/g,
    (_, r, g, b, alpha) => `rgb(${[r, g, b].map((v, i) => Math.round(channels(background)[i] + (Number(v) - channels(background)[i]) * Number(alpha))).join(', ')})`)
}
/** All new and compatibility tokens, recursively reduced to literal values. */
export function resolvedTokens(mode) {
  const theme = readFileSync(join(src, 'admin/theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const split = theme.indexOf('[data-theme="dark"]')
  const tokens = declarations(theme.slice(0, split))
  if (mode === 'dark') Object.assign(tokens, declarations(theme.slice(split)))
  const variables = { ...referencePalette(mode), ...tokens }
  const surface = resolve(tokens['--xp-surface'], variables)
  return Object.fromEntries(Object.entries(tokens).map(([name, value]) => {
    const resolved = resolve(value, variables)
    // The inverse foreground is painted on the accent, and the overlay remains a scrim.
    return [name, name === '--xp-overlay' ? resolved : composite(resolved, name === '--xp-accent-fg' ? resolve(tokens['--xp-accent'], variables) : surface)]
  }))
}
export function generateEditorCss() {
  const block = (selector, mode) => `${selector} {\n${Object.entries(resolvedTokens(mode)).map(([name, value]) => `  ${name}: ${value};`).join('\n')}\n}\n`
  return '/* generated — do not edit. Run pnpm generate:editor-css. Reference: Payload 4.0.0-beta.15. */\n'
    + block('.xp-slot-root', 'light') + '\n' + block("[data-theme='dark'] .xp-slot-root,\n.dark .xp-slot-root", 'dark')
    + '\n' + block('[class*="_PuckFields"] .xp-slot-root', 'light')
    + '\n' + readFileSync(join(src, 'ui/ui.css'), 'utf8') + '\n' + readFileSync(join(src, 'puck/editor/editor.chrome.css'), 'utf8')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(join(src, 'puck/editor/editor.css'), generateEditorCss())
}
