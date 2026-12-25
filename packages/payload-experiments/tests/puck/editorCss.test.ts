import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { ACCENT_REFERENCE_SURFACES } from '../../src/ui/accent.js'
import { generateEditorCss, resolvedTokens } from '../../../../scripts/generate-editor-css.mjs'
const source = new URL('../../src/', import.meta.url)
const declarations = (text: string): Record<string, string> => Object.fromEntries([...text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1]!, m[2]!.trim().replace(/\s+/g, ' ')]))
const require = createRequire(import.meta.url)
type CssNode = { type: string; name?: string; property?: string; value?: CssNode; prelude?: CssNode; block?: CssNode; children?: { toArray(): CssNode[] } }
const cssParser = createRequire(require.resolve('jsdom'))('css-tree') as {
  parse(source: string): CssNode
  walk(node: CssNode, visit: (node: CssNode) => void): void
  generate(node: CssNode): string
}
function generatedRules() {
  const result = new Map<string, CssNode>()
  cssParser.walk(cssParser.parse(readFileSync(new URL('puck/editor/editor.css', source), 'utf8')), node => {
    if (node.type === 'Rule') for (const selector of node.prelude!.children!.toArray()) result.set(cssParser.generate(selector), node)
  })
  return result
}
function properties(rule: CssNode) {
  return Object.fromEntries(rule.block!.children!.toArray().filter(node => node.type === 'Declaration')
    .map(node => [node.property!, cssParser.generate(node.value!)]))
}
// These selectors use only attributes, classes, pseudo-classes and element names.
function specificity(selector: string): [number, number, number] {
  const result: [number, number, number] = [0, 0, 0]
  cssParser.walk(cssParser.parse(`${selector}{}`), node => {
    if (node.type === 'IdSelector') result[0]++
    if (['ClassSelector', 'AttributeSelector', 'PseudoClassSelector'].includes(node.type)) result[1]++
    if (['TypeSelector', 'PseudoElementSelector'].includes(node.type)) result[2]++
  })
  return result
}
function contrast(foreground: string, background: string): number {
  function luminance(color: string) {
    const channels = color.startsWith('#') ? color.slice(1).match(/../g)!.map(channel => parseInt(channel, 16)) : color.match(/[\d.]+/g)!.map(Number)
    const linear = channels.map(channel => { const s = channel / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 })
    return .2126 * linear[0]! + .7152 * linear[1]! + .0722 * linear[2]!
  }
  const a = luminance(foreground), b = luminance(background)
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
}
test('committed editor.css is byte-identical to the in-memory generator', () => {
  expect(readFileSync(new URL('puck/editor/editor.css', source), 'utf8')).toBe(generateEditorCss())
})
test('the third token block restores light tokens only in the Puck field sidebar after the dark block', () => {
  const css = readFileSync(new URL('puck/editor/editor.css', source), 'utf8')
  const blocks = [...css.matchAll(/([^{}]+)\{([^}]+)\}/g)].filter(block => block[2]!.includes('--xp-bg:'))
  expect(blocks).toHaveLength(3)
  expect(blocks[2]![1]!.trim()).toBe('[class*="_PuckFields"] .xp-slot-root')
  expect(declarations(blocks[2]![2]!)).toEqual(declarations(blocks[0]![2]!))
  expect(blocks[2]!.index).toBeGreaterThan(blocks[1]!.index!)
})

test.each([
  ['.xp-ui-button--secondary', '--xp-text'], ['.xp-ui-button--primary', '--xp-accent-fg'],
  ['.xp-ui-button--danger', '--xp-error'],
  ['.xp-ui-error', '--xp-error'], ['.xp-ui-help', '--xp-text-2'], ['.xp-ui-field label', '--xp-text'],
])('sidebar %s colour beats the host dark-mode text override', (target, token) => {
  const selector = `[class*="_PuckFields"] .xp-slot-root ${target}`
  const rule = generatedRules().get(selector)
  expect(rule, selector).toBeDefined()
  expect(properties(rule!).color).toBe(`var(${token})`)
  const [ids, classes, elements] = specificity(selector)
  expect(ids > 0 || classes > 2 || classes === 2 && elements > 1).toBe(true)
})

test('sidebar enabled and solid disabled buttons meet their text contrast thresholds', () => {
  const rules = generatedRules()
  const disabled = properties(rules.get('[class*="_PuckFields"] .xp-puck-field .xp-ui-button:disabled')!)
  expect(disabled).toMatchObject({ opacity: '1', background: 'var(--xp-surface-3)', color: 'var(--xp-text-2)', 'border-color': 'var(--xp-border-strong)' })
  const css = readFileSync(new URL('puck/editor/editor.css', source), 'utf8')
  const tokens = declarations(css.match(/\[class\*="_PuckFields"\] \.xp-slot-root\s*\{([^}]+)\}/)![1]!)
  const resolve = (value: string): string => value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => tokens[name]!)
  const primary = properties(rules.get('.xp-ui-button--primary')!)
  const secondary = properties(rules.get('.xp-ui-button--secondary')!)
  for (const [variant, background] of [['primary', primary.background], ['secondary', secondary.background]] as const) {
    const foreground = properties(rules.get(`[class*="_PuckFields"] .xp-slot-root .xp-ui-button--${variant}`)!).color!
    expect(contrast(resolve(foreground), resolve(background!)), variant).toBeGreaterThanOrEqual(4.5)
  }
  expect(contrast(resolve(disabled.color!), resolve(disabled.background!))).toBeGreaterThanOrEqual(3)
})

test.each<[string, Record<string, string>]>([
  ['.xp-ui-combobox', { color: 'var(--xp-text)', background: 'var(--xp-surface)', 'border-color': 'var(--xp-border-strong)' }],
  ['.xp-ui-combobox:hover', { 'border-color': 'var(--xp-text-3)' }],
  ['.xp-ui-combobox:focus-visible', { outline: '2px solid var(--xp-focus)' }],
  ['.xp-ui-combobox[aria-invalid="true"]', { 'border-color': 'var(--xp-error)' }],
  ['.xp-ui-combobox:disabled', { opacity: '1', color: 'var(--xp-text-2)', background: 'var(--xp-surface-3)', 'border-color': 'var(--xp-border-strong)' }],
  ['.xp-ui-combobox>span:first-child', { color: 'inherit' }],
  ['.xp-ui-combobox-chevron', { 'border-right-color': 'var(--xp-text-2)', 'border-bottom-color': 'var(--xp-text-2)' }],
  ['.xp-ui-combobox-popup', { color: 'var(--xp-text)', background: 'var(--xp-surface)', 'border-color': 'var(--xp-border-strong)' }],
  ['.xp-ui-combobox-option', { color: 'var(--xp-text)' }],
  ['.xp-ui-combobox-option[data-active="true"]', { color: 'var(--xp-text)', background: 'var(--xp-surface-3)', outline: '1px solid var(--xp-border-strong)' }],
  ['.xp-ui-combobox-option[aria-disabled="true"]', { color: 'var(--xp-text-3)' }],
  ['.xp-ui-combobox-group', { color: 'var(--xp-text-2)' }],
])('sidebar %s restores dropdown colors above the host dark-mode override', (target, expected) => {
  const selector = `[class*="_PuckFields"] .xp-slot-root ${target}`
  const rule = generatedRules().get(selector)
  expect(rule, selector).toBeDefined()
  expect(properties(rule!)).toMatchObject(expected)
  const [ids, classes, elements] = specificity(selector)
  expect(ids > 0 || classes > 2 || classes === 2 && elements > 1).toBe(true)
})

test('dropdown values inherit disabled colors and disabled options override the active highlight', () => {
  const rules = generatedRules()
  const prefix = '[class*="_PuckFields"] .xp-slot-root '
  const selectors = [...rules.keys()]
  // SelectControl keeps the keyboard/pointer option distinct from the saved selection.
  const selected = `${prefix}.xp-ui-combobox-option[data-active="true"]`
  const disabled = `${prefix}.xp-ui-combobox-option[aria-disabled="true"]`
  expect(selectors.indexOf(disabled)).toBeGreaterThan(selectors.indexOf(selected))
  const css = readFileSync(new URL('puck/editor/editor.css', source), 'utf8')
  const tokens = declarations(css.match(/\[class\*="_PuckFields"\] \.xp-slot-root\s*\{([^}]+)\}/)![1]!)
  const resolve = (value: string): string => value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => tokens[name]!)
  for (const target of ['.xp-ui-combobox', '.xp-ui-combobox:disabled', '.xp-ui-combobox-popup', '.xp-ui-combobox-option[data-active="true"]']) {
    const style = properties(rules.get(prefix + target)!)
    expect(contrast(resolve(style.color!), resolve(style.background!)), target).toBeGreaterThanOrEqual(4.5)
  }
  // The fallback leaves the Puck field override subtree and uses these shared
  // declarations with tokens copied from the trigger by SelectControl.
  expect(properties(rules.get('.xp-ui-combobox-popup')!)).toMatchObject({ color: 'var(--xp-text)', background: 'var(--xp-surface)', border: '1px solid var(--xp-border-strong)' })
})

test('installed Puck still ships the field-panel class used by the sidebar theme boundary', () => {
  const shipped = readFileSync(require.resolve('@puckeditor/core/puck.css'), 'utf8')
  expect(shipped).toMatch(/\._PuckFields_[a-z0-9]+_\d+/)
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

test('reference generation is pinned independently to Payload UI 4.0.0-beta.15 and known palette literals', () => {
  const require = createRequire(import.meta.url)
  const entry = require.resolve('@payloadcms/ui')
  const dist = entry.slice(0, entry.lastIndexOf('/dist/') + 5)
  const installed = JSON.parse(readFileSync(join(dirname(dist), 'package.json'), 'utf8')) as { version: string }
  expect(installed.version).toBe('4.0.0-beta.15')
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

test('only the labelled header offers selection focus and pointer affordance', () => {
  const rules = generatedRules()
  expect(properties(rules.get('.xp-slot-header')!).cursor).toBe('pointer')
  expect(properties(rules.get('.xp-slot-chrome')!).cursor).toBeUndefined()
  expect(properties(rules.get('.xp-slot-header:focus-visible')!).outline).toBe('2px solid var(--xp-focus)')
  const selected = [...rules.entries()].find(([selector]) => selector.includes('.xp-slot-chrome[data-selected='))![1]
  expect(properties(selected)['border-color']).toBe('var(--xp-focus)')
  expect(properties(selected)['box-shadow']).toBe('inset 0 0 0 2px var(--xp-focus)')
})

test('sidebar chips stay compact, active groups are marked, and narrow headers keep one name line', () => {
  const rules = generatedRules()
  expect(properties(rules.get('.xp-slot-sidebar .xp-ui-status')!)).toMatchObject({ 'justify-self': 'start', width: 'max-content' })
  expect(properties(rules.get('.xp-slot-header')!)['flex-wrap']).toBe('nowrap')
  expect(properties(rules.get('.xp-slot-title')!)).toMatchObject({ 'min-width': '0', 'white-space': 'nowrap', 'text-overflow': 'ellipsis' })
  expect(properties(rules.get('.xp-slot-editor .xp-ui-tablist')!)['flex-wrap']).toBe('wrap')
  expect(properties(rules.get('.xp-ui-tab')!)).toMatchObject({ 'min-width': '0', 'max-width': '100%', 'overflow-wrap': 'anywhere', 'white-space': 'normal' })
  expect([...rules.keys()].some(selector => selector.includes('version-menu'))).toBe(false)
})


test('unbound and deleted sentences wrap and Puck uses shared confirmation spacing', () => {
  const rules = generatedRules()
  expect(properties(rules.get('.xp-slot-title-sentence')!)).toMatchObject({ 'white-space': 'normal', overflow: 'visible', 'text-overflow': 'clip' })
  expect(properties(rules.get('.xp-ui-confirm-actions')!)).toMatchObject({ gap: 'var(--xp-space-2)', 'justify-content': 'flex-end' })
  expect(properties(rules.get('.xp-ui-dialog::backdrop')!).background).toBe('var(--xp-overlay)')
  expect(properties(rules.get('.xp-ui-dialog>.xp-ui-banner:has(+.xp-ui-field)')!)['margin-block-end']).toBe('var(--xp-space-4)')
  expect(rules.has('.xp-slot-copy-confirm')).toBe(false)
  expect(rules.has('.xp-slot-confirm')).toBe(false)
  expect(rules.has('.xp-slot-sidebar h4')).toBe(false)
})


test('compact version rows wrap by available width and preserve accessible labels', () => {
  const rules = generatedRules()
  expect(properties(rules.get('.xp-slot-version-row')!)).toMatchObject({ display: 'grid', 'grid-template-columns': 'minmax(0,1fr) 72px', 'min-width': '0' })
  expect(properties(rules.get('.xp-slot-version-name')!)).toMatchObject({ display: 'contents' })
  expect(properties(rules.get('.xp-slot-version-traffic')!).display).toBe('contents')
  expect(properties(rules.get('.xp-slot-version-row .xp-ui-field>label')!)).toMatchObject({ position: 'absolute', 'clip-path': 'inset(50%)' })
  expect(properties(rules.get('.xp-slot-version-actions')!).display).toBe('flex')
  expect(properties(rules.get('.xp-slot-version-actions .xp-ui-button')!)).toMatchObject({ height: 'auto', 'min-height': '30px' })
  expect(properties(rules.get('.xp-slot-sidebar .xp-slot-test-heading')!)).toMatchObject({ 'grid-template-columns': 'minmax(0,1fr) auto', gap: 'var(--xp-space-2)' })
})

test('locked fields remain legible and attention never requires animation', () => {
  const rules = generatedRules()
  expect(properties(rules.get('.xp-slot-sidebar .xp-ui-input[aria-disabled="true"]')!)).toMatchObject({ opacity: '1', background: 'var(--xp-surface-3)', color: 'var(--xp-text-2)' })
  expect(properties(rules.get('.xp-slot-lock-notice[data-attention="true"]')!).outline).toBe('2px solid var(--xp-error)')
  const css = readFileSync(new URL('puck/editor/editor.css', source), 'utf8')
  expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.xp-slot-lock-notice \{ transition: outline-color 180ms;/)
})


test('version buttons cover the card and have a focus ring; feedback spans the row', () => {
  const rules = generatedRules()
  expect(properties(rules.get('.xp-slot-version-open')!)).toMatchObject({ position: 'absolute', inset: '0' })
  expect(properties(rules.get('.xp-slot-version-group')!).position).toBe('relative')
  expect(rules.has('.xp-slot-version-open::before')).toBe(false)
  // The shown card has a full ring in the focus color (not only a tint, and never a stripe).
  expect(properties(rules.get('.xp-slot-version-group[data-active="true"]')!)).toMatchObject({
    background: 'var(--xp-surface-2)', 'border-color': 'var(--xp-focus)', 'box-shadow': 'inset 0 0 0 1px var(--xp-focus)',
  })
  expect([...rules.keys()].some(selector => /version-group\[data-active[^\]]*\]\s*(::?before|::?after)/.test(selector))).toBe(false)
  // Hover reads on the card's own border, and never replaces the shown card's ring.
  expect([...rules.keys()].some(selector => selector.startsWith('.xp-slot-version-open:enabled:hover'))).toBe(false)
  expect([...rules.keys()].find(selector => selector.includes('.xp-slot-version-open:enabled:hover'))).toMatch(/^\.xp-slot-version-group:not\(\[data-active="true"\]\):has\(/)
  // Every field stays above the card button, whatever its readonly state: a busy save or a lock
  // never sends a click on a value to "Show version".
  const raised = [...rules.keys()].find(selector => selector.startsWith('.xp-slot-version-open+.xp-slot-version-row'))!
  expect(raised).not.toContain('readonly')
  expect(raised).toMatch(/:is\([^)]*\binput\b/)
  expect(properties(rules.get(raised)!).position).toBe('relative')
  expect(properties(rules.get('.xp-slot-version-open:focus-visible')!).outline).toBe('2px solid var(--xp-focus)')
  expect(properties(rules.get('.xp-slot-version-row .xp-ui-error')!)['grid-column']).toBe('1/-1')
  expect(properties(rules.get('.xp-slot-version-saved')!)).toMatchObject({ 'grid-column': '1/-1', 'min-height': '16px' })
  expect(rules.has('.xp-slot-version-saved[aria-hidden="true"]')).toBe(false)
  expect(properties(rules.get('.xp-ui-input--number')!)['text-align']).toBe('end')
  expect([...rules.keys()].some(selector => selector.includes('.xp-slot-lock-notice:has'))).toBe(false)
  expect(properties(rules.get('.xp-slot-lock-notice[data-attention="true"]')!)).toMatchObject({ background: 'var(--xp-error-bg)', color: 'var(--xp-error)' })
})

test('routine statuses in the Test block read as text; Paused and Needs attention keep their badge', () => {
  const rules = generatedRules()
  const plain = [...rules.keys()].filter(selector => /^\.xp-slot-(header|test-heading) \.xp-ui-status:not/.test(selector))
  expect(plain).toHaveLength(2)
  for (const selector of plain) {
    expect(selector).toContain('.xp-ui-status--paused')
    expect(selector).toContain('.xp-ui-status--needs-attention')
    expect(properties(rules.get(selector)!)).toMatchObject({ background: 'transparent', border: '0', padding: '0' })
  }
})

test('a drawer confirmation dims the paused form and keeps its actions in view as it scrolls', () => {
  const rules = generatedRules()
  expect(properties(rules.get('.xp-ui-drawer-body[inert]')!).opacity).toBe('.5')
  expect(properties(rules.get('.xp-ui-drawer>.xp-ui-dialog-header[inert] .xp-ui-button-group')!).opacity).toBe('.5')
  expect(properties(rules.get('.xp-ui-drawer-footer')!)).toMatchObject({ 'max-height': '80%', overflow: 'auto', 'min-height': '0' })
  expect(properties(rules.get('.xp-ui-drawer-confirm>.xp-ui-confirm-actions:last-child')!)).toMatchObject({ position: 'sticky', bottom: '0', background: 'var(--xp-surface)' })
})
