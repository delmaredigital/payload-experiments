// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { renderToString } from 'react-dom/server'

vi.hoisted(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
import { Puck, useGetPuck, type Config, type Data } from '@puckeditor/core'
import { ExperimentSlotEditor } from '../../../src/puck/editor/ExperimentSlotEditor.js'
import { experimentOutlinePlugin } from '../../../src/puck/editor/experimentOutlinePlugin.js'
import { editorCopy as C } from '../../../src/puck/editor/copy.js'
import { setArms } from '../../../src/puck/editor/armsCache.js'

const doc = { id: 'test', slug: 'test', name: 'Outline test', status: 'draft', arms: [
  { key: 'control', kind: 'control', label: 'Original' },
  { key: 'variantA', kind: 'variant', label: 'Variant A' },
] }
// Keep the shared document-read assertions independent of the optional placement read.
const experimentFetch = vi.fn<typeof fetch>()
const config: Config = { components: {
  ExperimentSlot: ExperimentSlotEditor,
  Text: { fields: { text: { type: 'text' } }, render: ({ text }) => <p>{text}</p> },
  Container: { fields: { children: { type: 'slot' } }, render: ({ children: Children }) => <Children /> },
  Legacy: { render: ({ puck }) => <>{puck.renderDropZone({ zone: 'legacy' })}</> },
} }
function block(id: string, testId: string | null = 'test', orphan = false) {
  return { type: 'ExperimentSlot', props: { id, experiment: testId ? { id: testId, slug: 'test' } : null,
    control: [], variantA: [], variantB: [],
    variantC: orphan ? [{ type: 'Text', props: { id: `${id}-text`, text: 'Orphan content' } }] : [],
  } }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
  // jsdom lacks CSS.escape; use the CSSOM escape form for punctuation in these ids.
  vi.stubGlobal('CSS', { escape: vi.fn((value: string) => value.replace(/[^a-zA-Z0-9_-]/g, char => `\\${char.codePointAt(0)!.toString(16)} `)) })
  experimentFetch.mockReset().mockResolvedValue({ ok: true, json: async () => doc } as Response)
  vi.stubGlobal('fetch', vi.fn((...args: Parameters<typeof fetch>) => String(args[0]).endsWith('/xp/editor-surface')
    ? Promise.resolve(new Response(JSON.stringify({ canManage: true, canReadResults: true }))) : String(args[0]).includes('/xp-experiments?') ? Promise.resolve(Response.json({ docs: [doc] })) : String(args[0]).endsWith('/preflight')
    ? Promise.resolve(new Response(JSON.stringify({ placements: [] }))) : experimentFetch(...args)))
  for (const id of ['test', 'unknown', 'failed']) setArms(id, undefined)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function mount(data: Data, preview = false) {
  return render(<Puck config={config} data={data} plugins={[experimentOutlinePlugin(), {
    overrides: { outline: ({ children }) => <div data-testid="other-plugin">{children}</div> },
  }]} overrides={{ outline: ({ children }) => <aside data-testid="host-outline">{children}</aside> }}
    iframe={{ enabled: false }} ui={{ itemExpanded: Object.fromEntries(['two-arm', 'orphan', 'unbound', 'pending', 'nested', 'container', 'legacy', 'zoned', 'escaped"id'].map(id => [id, true])) }}>
    <Puck.Outline />{preview ? <Puck.Preview /> : null}
  </Puck>)
}

function rows(id: string) {
  const item = [...document.querySelectorAll('li[data-puck-layer-tree-id]')].find(row => row.getAttribute('data-puck-layer-tree-id') === id)
  expect(item, `Puck outline item attribute changed: ${id}`).toBeTruthy()
  const zones = [...item!.children].filter(child => child.matches('div[class*="Layer-zones"]'))
  expect(zones.map(zone => within(zone as HTMLElement).getAllByText(/^(Original|Variant [ABC])$/)[0]!.textContent), 'Puck zone containers/order changed').toEqual(['Original', 'Variant A', 'Variant B', 'Variant C'])
  return zones
}
function visibility(id: string) {
  // jsdom evaluates these sibling selectors and display:none. There is no layout
  // dependency: assert computed display on the real zone containers, not a mock tree.
  return rows(id).map(row => getComputedStyle(row).display !== 'none')
}

test('real outline hides only absent empty slots; orphan, unknown and Original remain visible; host overrides compose', () => {
  setArms('test', ['control', 'variantA'])
  mount({ root: { props: {} }, content: [block('two-arm'), block('orphan', 'test', true), block('unbound', null), block('pending', 'unknown')] })
  expect(screen.getByTestId('host-outline').querySelector('li')).toBeTruthy()
  expect(screen.getByTestId('other-plugin').contains(screen.getByTestId('host-outline'))).toBe(true)
  expect(visibility('two-arm')).toEqual([true, true, false, false])
  expect(visibility('orphan')).toEqual([true, true, false, true])
  expect(visibility('unbound')).toEqual([true, false, false, false])
  expect(visibility('pending')).toEqual([true, true, true, true])
  // A DropLine can precede the inner row while dragging; it must never shift zone indexes.
  const row = rows('two-arm')[0]!.parentElement!
  const dropLine = document.createElement('div')
  dropLine.className = '_DropLine_contract_1'
  row.prepend(dropLine)
  expect(visibility('two-arm')).toEqual([true, true, false, false])
  for (const style of document.querySelectorAll('style[data-xp-outline]')) {
    const declarations = [...style.textContent!.matchAll(/\{([^}]+)\}/g)].map(match => match[1]!.trim())
    expect(declarations.every(value => value === 'display: none; pointer-events: none;')).toBe(true)
    expect(style.textContent).not.toMatch(/#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(|(?:color|background)\s*:/i)
  }
})

test('walks nested slots and legacy zones and escapes item ids', () => {
  setArms('test', ['control', 'variantA'])
  mount({ root: { props: {} }, content: [
    { type: 'Container', props: { id: 'container', children: [block('nested')] } },
    { type: 'Legacy', props: { id: 'legacy' } }, block('escaped"id'),
  ], zones: { 'legacy:legacy': [block('zoned')] } })
  for (const id of ['nested', 'zoned', 'escaped"id']) expect(visibility(id)).toEqual([true, true, false, false])
  expect(CSS.escape).toHaveBeenCalledWith('escaped"id')
})

test('editor fetch fills cache, tab-return refetch updates it, marked tab uses its page label, and saved page data stays unchanged', async () => {
  const data: Data = { root: { props: {} }, content: [block('orphan', 'test', true)], zones: {} }
  const before = structuredClone(data)
  let saved: Data | undefined
  function Save() {
    const getPuck = useGetPuck()
    return <button onClick={() => { saved = getPuck().appState.data }}>Save page</button>
  }
  const changed = vi.fn()
  // Save reads Puck's public page state, just as the host does; loading must not dispatch props.
  render(<Puck config={config} data={data} plugins={[experimentOutlinePlugin()]} onChange={changed}
    iframe={{ enabled: false }} ui={{ itemExpanded: { orphan: true } }}>
    <Puck.Outline /><Puck.Preview /><Save />
  </Puck>)
  await screen.findByRole('tab', { name: 'Variant C · not in this test' })
  expect(visibility('orphan')).toEqual([true, false, false, false])
  expect(screen.queryByText(/Variant C has content/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Save page' }))
  expect(saved).toEqual(before)
  expect(data).toEqual(before)
  experimentFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ...doc, arms: [doc.arms[0],
    { key: 'variantB', kind: 'variant', label: 'New B' }, { key: 'variantC', kind: 'variant', label: 'Custom name' },
  ] }) } as Response)
  returnToTab()
  await screen.findByRole('tab', { name: 'New B' })
  expect(visibility('orphan')).toEqual([true, false, false, false])
  expect(screen.queryByText(/Variant C has content/)).toBeNull()
  expect(experimentFetch).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Save page' }))
  expect(saved).toEqual(before)
  expect(changed).not.toHaveBeenCalled()
  expect(data).toEqual(before)
  act(() => setArms('test', ['control']))
  expect(visibility('orphan')).toEqual([true, false, false, false])
})

test('bound loading and failed fetch keep every zone visible, even with a previously cached document', async () => {
  setArms('failed', ['control', 'variantA'])
  let fail!: (reason: Error) => void
  experimentFetch.mockReturnValue(new Promise((_, reject) => { fail = reject }))
  mount({ root: { props: {} }, content: [block('pending', 'failed')] }, true)
  expect(visibility('pending')).toEqual([true, true, true, true])
  await act(async () => { fail(new Error('offline')) })
  await screen.findByText("Couldn't load this test. Try selecting it again.")
  expect(visibility('pending')).toEqual([true, true, true, true])
})

function returnToTab() {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  fireEvent(document, new Event('visibilitychange'))
}

test('focus and visibility return share one read for two blocks and hidden tabs do not read', async () => {
  const view = mount({ root: { props: {} }, content: [block('two-arm'), block('orphan')] }, true)
  await waitFor(() => expect(visibility('two-arm')).toEqual([true, false, false, false]))
  expect(experimentFetch).toHaveBeenCalledTimes(1)
  const now = vi.spyOn(Date, 'now').mockReturnValue(0)
  await act(async () => { fireEvent(window, new Event('focus')); returnToTab() })
  expect(experimentFetch).toHaveBeenCalledTimes(2)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  fireEvent(window, new Event('focus'))
  expect(experimentFetch).toHaveBeenCalledTimes(2)
  now.mockReturnValue(100)
  await act(async () => { returnToTab() })
  expect(experimentFetch).toHaveBeenCalledTimes(3)
  expect(visibility('orphan')).toEqual([true, false, false, false])
  view.unmount()
  now.mockReturnValue(200)
  returnToTab()
  expect(experimentFetch).toHaveBeenCalledTimes(3)
})

test('during a refetch hidden rows stay hidden without flicker and the marked leftover tab stays visible', async () => {
  mount({ root: { props: {} }, content: [block('orphan', 'test', true)] }, true)
  await screen.findByRole('tab', { name: 'Variant C · not in this test' })
  let finish!: (response: Response) => void
  experimentFetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  returnToTab()
  expect(experimentFetch).toHaveBeenCalledTimes(2)
  expect(visibility('orphan')).toEqual([true, false, false, false])
  expect(screen.getByRole('tab', { name: 'Variant C · not in this test' })).toBeTruthy()
  await act(async () => { finish({ ok: true, json: async () => doc } as Response) })
  expect(visibility('orphan')).toEqual([true, false, false, false])
})

test.each([false, true])('a second block joins known arms and the pending fetch; the next editor clears stale arms (orphan: %s)', async orphan => {
  function AddBlock() {
    const getPuck = useGetPuck()
    return <button onClick={() => {
      const { appState, dispatch } = getPuck()
      dispatch({ type: 'setData', data: { ...appState.data, content: [...appState.data.content, block('orphan')] } })
    }}>Add block</button>
  }
  const view = render(<Puck config={config} data={{ root: { props: {} }, content: [block('two-arm', 'test', orphan)] }}
    plugins={[experimentOutlinePlugin()]} iframe={{ enabled: false }} ui={{ itemExpanded: { 'two-arm': true, orphan: true } }}>
    <Puck.Outline /><Puck.Preview /><AddBlock />
  </Puck>)
  const knownVisibility = [true, false, false, false]
  await waitFor(() => expect(visibility('two-arm')).toEqual(knownVisibility))
  expect(experimentFetch).toHaveBeenCalledTimes(1)
  let finish!: (response: Response) => void
  experimentFetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  returnToTab()
  expect(experimentFetch).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Add block' }))
  await waitFor(() => expect(document.querySelectorAll('.xp-slot-editor')).toHaveLength(2))
  expect(visibility('two-arm')).toEqual(knownVisibility)
  expect(visibility('orphan')).toEqual([true, false, false, false])
  expect(Boolean(screen.queryByRole('tab', { name: 'Variant C · not in this test' }))).toBe(orphan)
  expect(experimentFetch).toHaveBeenCalledTimes(2)
  await act(async () => { finish({ ok: true, json: async () => doc } as Response) })
  view.unmount()

  // No mounted consumer remains: a fresh editor must not trust the old document.
  experimentFetch.mockReturnValueOnce(new Promise(() => {}))
  mount({ root: { props: {} }, content: [block('two-arm')] }, true)
  expect(visibility('two-arm')).toEqual([true, true, true, true])
  expect(experimentFetch).toHaveBeenCalledTimes(3)
})

test('a failed background read keeps the known arms and the outline in place', async () => {
  mount({ root: { props: {} }, content: [block('two-arm')] }, true)
  await waitFor(() => expect(visibility('two-arm')).toEqual([true, false, false, false]))
  experimentFetch.mockRejectedValueOnce(new Error('offline'))
  await act(async () => { returnToTab() })
  expect(experimentFetch).toHaveBeenCalledTimes(2)
  expect(visibility('two-arm')).toEqual([true, false, false, false])
  expect(screen.queryByText("Couldn't load this test. Try selecting it again.")).toBeNull()
})

test('SSR of the real outline with an unbound block needs no CSS browser global', () => {
  vi.stubGlobal('CSS', undefined)
  let html = ''
  expect(() => { html = renderToString(<Puck config={config} data={{ root: { props: {} }, content: [block('unbound', null)] }}
    plugins={[experimentOutlinePlugin()]} iframe={{ enabled: false }}><Puck.Outline /></Puck>) }).not.toThrow()
  expect(html).not.toContain('pointer-events: none')
})

test('typing in an unrelated field does not regenerate rules and preserves the style without mutations', () => {
  setArms('test', ['control', 'variantA'])
  function UnrelatedField() {
    const getPuck = useGetPuck()
    return <input aria-label="Unrelated field" onChange={event => {
      const { appState, dispatch } = getPuck()
      dispatch({ type: 'setData', data: { ...appState.data, root: { props: { title: event.target.value } } } })
    }} />
  }
  render(<Puck config={config} data={{ root: { props: {} }, content: [block('two-arm')] }}
    plugins={[experimentOutlinePlugin()]} iframe={{ enabled: false }} ui={{ itemExpanded: { 'two-arm': true } }}>
    <Puck.Outline /><UnrelatedField />
  </Puck>)
  const style = document.querySelector('style[data-xp-outline="two-arm"]')!
  const text = style.textContent
  expect(text).toContain('display: none')
  const observer = new MutationObserver(() => {})
  observer.observe(style.parentNode!, { childList: true, subtree: true, characterData: true })
  const escapes = vi.mocked(CSS.escape).mock.calls.length
  expect(escapes).toBeGreaterThan(0)
  for (const value of ['H', 'He', 'Hello']) fireEvent.change(screen.getByLabelText('Unrelated field'), { target: { value } })
  expect(CSS.escape).toHaveBeenCalledTimes(escapes)
  expect(document.querySelector('style[data-xp-outline="two-arm"]')).toBe(style)
  expect(style.textContent).toBe(text)
  expect(observer.takeRecords().filter(record => record.target === style || style.contains(record.target))).toEqual([])
  observer.disconnect()
})

test('30 root items use real Puck virtualized Layer markup and hide absent empty version rows', async () => {
  // jsdom has no layout; provide scroll geometry so TanStack can mount the real virtual rows.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, bottom: 800, right: 800, width: 800, height: 800, toJSON() {},
  })
  setArms('test', ['control', 'variantA'])
  const content = [block('two-arm'), ...Array.from({ length: 29 }, (_, index) => ({ type: 'Text', props: { id: `text-${index}`, text: `Item ${index}` } }))]
  render(<div style={{ overflow: 'auto', height: 800 }}><Puck config={config} data={{ root: { props: {} }, content }}
    plugins={[experimentOutlinePlugin()]} iframe={{ enabled: false }} ui={{ itemExpanded: { 'two-arm': true } }}>
    <Puck.Outline />
  </Puck></div>)
  await waitFor(() => expect(document.querySelector('li[data-puck-layer-tree-id="two-arm"][data-index="0"]')).toBeTruthy())
  expect(visibility('two-arm')).toEqual([true, true, false, false])
})


test('real Puck zone rows follow the plugin slot-field order with the required row structure', () => {
  setArms('test', ['control', 'variantA'])
  mount({ root: { props: {} }, content: [block('two-arm')] })
  const slotFields = Object.entries(ExperimentSlotEditor.fields!).filter(([, field]) => field.type === 'slot').reverse()
  expect(slotFields.map(([key]) => key)).toEqual(['control', 'variantA', 'variantB', 'variantC'])
  const zones = rows('two-arm')
  expect(zones).toHaveLength(slotFields.length)
  for (const [index, zone] of zones.entries()) {
    expect(zone.firstElementChild?.matches('div[class*="LayerTree-zoneTitle"]')).toBe(true)
    expect(zone.firstElementChild?.textContent?.trim()).toBe(slotFields[index]![1].label)
    expect(zone.lastElementChild?.matches('ul[class*="LayerTree"]')).toBe(true)
    expect(zone.children).toHaveLength(2)
    // React's childZone.zoneCompound is only a key; Puck does not render it.
    // Empty versions also have no child component id to use as an alternative.
    expect(zone.getAttributeNames()).toEqual(['class'])
    expect(zone.querySelector('[data-zone], [data-zone-compound], [data-puck-zone], [data-puck-dropzone]')).toBeNull()
  }
})


test('each real block outline follows its own active tab, including leftover content; hidden rows have no pointer targets', async () => {
  mount({ root: { props: {} }, content: [block('two-arm'), block('orphan', 'test', true)] }, true)
  await screen.findByRole('tab', { name: 'Variant C · not in this test' })
  expect(visibility('two-arm')).toEqual([true, false, false, false])
  expect(visibility('orphan')).toEqual([true, false, false, false])
  const editors = document.querySelectorAll('.xp-slot-editor')
  fireEvent.click(within(editors[0] as HTMLElement).getByRole('tab', { name: 'Variant A' }))
  expect(visibility('two-arm')).toEqual([false, true, false, false])
  expect(visibility('orphan')).toEqual([true, false, false, false])
  fireEvent.click(within(editors[1] as HTMLElement).getByRole('tab', { name: 'Variant C · not in this test' }))
  expect(visibility('orphan')).toEqual([false, false, false, true])
  for (const row of rows('orphan').slice(0, 3)) {
    expect(getComputedStyle(row).display).toBe('none')
    expect(getComputedStyle(row).pointerEvents).toBe('none')
    expect(getComputedStyle(row.firstElementChild!).pointerEvents).toBe('none')
  }
})

test('unknown markup, row count or row order reveals every version and recovers when the contract returns', async () => {
  setArms('test', ['control', 'variantA'])
  mount({ root: { props: {} }, content: [block('two-arm')] })
  const zones = rows('two-arm')
  const row = zones[0]!.parentElement!
  const shown = () => [...row.children].filter(child => child.matches('div[class*="Layer-zones"]')).every(child => getComputedStyle(child).display !== 'none')
  expect(visibility('two-arm')).toEqual([true, true, false, false])
  await act(async () => { zones[3]!.remove() })
  expect(shown()).toBe(true)
  await act(async () => { row.append(zones[3]!) })
  expect(visibility('two-arm')).toEqual([true, true, false, false])
  const label = zones[1]!.firstElementChild!
  const labelClass = label.className
  await act(async () => { label.className = 'future-zone-title' })
  expect(shown()).toBe(true)
  await act(async () => { label.className = labelClass })
  expect(visibility('two-arm')).toEqual([true, true, false, false])
  await act(async () => { row.insertBefore(zones[2]!, zones[1]!) })
  expect(shown()).toBe(true)
  await act(async () => { row.insertBefore(zones[1]!, zones[2]!) })
  expect(visibility('two-arm')).toEqual([true, true, false, false])
})

test('two editors with matching block ids keep tab state and outline styles isolated', async () => {
  const first = mount({ root: { props: {} }, content: [block('two-arm')] }, true)
  const second = mount({ root: { props: {} }, content: [block('two-arm')] }, true)
  await waitFor(() => expect(screen.getAllByRole('tab', { name: 'Variant A' })).toHaveLength(2))
  fireEvent.click(within(first.container).getByRole('tab', { name: 'Variant A' }))
  const visible = (container: HTMLElement) => [...container.querySelectorAll('li[data-puck-layer-tree-id="two-arm"] > div[class*="Layer-zones"]')].map(row => getComputedStyle(row).display !== 'none')
  expect(visible(first.container)).toEqual([false, true, false, false])
  expect(visible(second.container)).toEqual([true, false, false, false])
})


test('a drag keeps its measured outline targets fixed and disables version switching until it ends', async () => {
  let getPuck!: ReturnType<typeof useGetPuck>
  function Probe() { getPuck = useGetPuck(); return null }
  render(<Puck config={config} data={{ root: { props: {} }, content: [block('two-arm')] }} plugins={[experimentOutlinePlugin()]}
    iframe={{ enabled: false }} ui={{ itemExpanded: { 'two-arm': true } }}><Puck.Outline /><Puck.Preview /><Probe /></Puck>)
  await screen.findByRole('tab', { name: 'Variant A' })
  expect(visibility('two-arm')).toEqual([true, false, false, false])
  act(() => getPuck().dispatch({ type: 'setUi', ui: { isDragging: true }, recordHistory: false }))
  const variant = screen.getByRole<HTMLButtonElement>('tab', { name: 'Variant A', hidden: true })
  expect(variant.disabled).toBe(true)
  fireEvent.click(variant)
  expect(visibility('two-arm')).toEqual([true, false, false, false])
  act(() => setArms('test', ['control', 'variantB']))
  expect(visibility('two-arm')).toEqual([true, false, false, false])
  act(() => getPuck().dispatch({ type: 'setUi', ui: { isDragging: false }, recordHistory: false }))
  fireEvent.click(screen.getByRole('tab', { name: 'Variant A' }))
  expect(visibility('two-arm')).toEqual([false, true, false, false])
})


test('expanding or recovering from fallback during a drag never hides newly measured targets', async () => {
  let getPuck!: ReturnType<typeof useGetPuck>
  function Probe() { getPuck = useGetPuck(); return null }
  render(<Puck config={config} data={{ root: { props: {} }, content: [block('two-arm')] }} plugins={[experimentOutlinePlugin()]}
    iframe={{ enabled: false }}><Puck.Outline /><Puck.Preview /><Probe /></Puck>)
  await screen.findByRole('tab', { name: 'Variant A' })
  await act(async () => { getPuck().dispatch({ type: 'setUi', ui: { isDragging: true, itemExpanded: { 'two-arm': true } }, recordHistory: false }) })
  expect(visibility('two-arm')).toEqual([true, true, true, true])
  act(() => getPuck().dispatch({ type: 'setUi', ui: { isDragging: false }, recordHistory: false }))
  expect(visibility('two-arm')).toEqual([true, false, false, false])
  act(() => getPuck().dispatch({ type: 'setUi', ui: { isDragging: true }, recordHistory: false }))
  const label = rows('two-arm')[1]!.firstElementChild!
  const labelClass = label.className
  await act(async () => { label.className = 'future-zone-title' })
  expect(visibility('two-arm')).toEqual([true, true, true, true])
  await act(async () => { label.className = labelClass })
  expect(visibility('two-arm')).toEqual([true, true, true, true])
  act(() => getPuck().dispatch({ type: 'setUi', ui: { isDragging: false }, recordHistory: false }))
  expect(visibility('two-arm')).toEqual([true, false, false, false])
})

test('unbound populated versions have default labels and Outline follows their open tab; Original-only keeps one tab', async () => {
  const view = mount({ root: { props: {} }, content: [block('unbound', null, true)] }, true)
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Original', 'Variant C'])
  expect(visibility('unbound')).toEqual([true, false, false, false])
  fireEvent.click(screen.getByRole('tab', { name: 'Variant C' }))
  expect(screen.getByText('Orphan content')).toBeTruthy()
  expect(visibility('unbound')).toEqual([false, false, false, true])
  view.unmount()
  mount({ root: { props: {} }, content: [block('unbound', null)] }, true)
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Original'])
})

test.each([false, true])('Outline follows the open tab with identical rules (bound: %s)', async bound => {
  const item = block('unbound', bound ? 'test' : null, true)
  const populated = { ...item, props: { ...item.props, variantA: [{ type: 'Text', props: { id: 'a-text', text: 'A content' } }] } }
  mount({ root: { props: {} }, content: [populated] }, true)
  await screen.findByRole('tab', { name: bound ? 'Variant C · not in this test' : 'Variant C' })
  for (const [label, index] of [['Original', 0], ['Variant A', 1], [bound ? 'Variant C · not in this test' : 'Variant C', 3]] as const) {
    fireEvent.click(screen.getByRole('tab', { name: label }))
    expect(visibility('unbound')).toEqual([0, 1, 2, 3].map(position => position === index))
  }
})

test('the active empty unbound version retains its Outline drop target', async () => {
  let getPuck!: ReturnType<typeof useGetPuck>
  function Probe() { getPuck = useGetPuck(); return null }
  render(<Puck config={config} data={{ root: { props: {} }, content: [block('unbound', null, true)] }}
    plugins={[experimentOutlinePlugin()]} iframe={{ enabled: false }} ui={{ itemExpanded: { unbound: true } }}>
    <Puck.Outline /><Puck.Preview /><Probe />
  </Puck>)
  const tab = await screen.findByRole('tab', { name: 'Variant C' })
  fireEvent.click(tab)
  act(() => {
    const { appState, dispatch } = getPuck()
    dispatch({ type: 'setData', data: { ...appState.data, content: appState.data.content.map(item => ({ ...item, props: { ...item.props, variantC: [] } })) } })
  })
  await waitFor(() => expect(visibility('unbound')[3]).toBe(true))
  expect(visibility('unbound')[2]).toBe(false)
  expect(screen.getByRole('tab', { name: 'Variant C' }).getAttribute('aria-selected')).toBe('true')
})

test.each(['unknown', 'empty'])('populated leftover tabs survive an empty shared arms cache (%s)', async state => {
  mount({ root: { props: {} }, content: [block('orphan', 'test', true)] }, true)
  const label = 'Variant C · not in this test'
  await screen.findByRole('tab', { name: label })
  act(() => setArms('test', state === 'empty' ? [] : undefined))
  fireEvent.click(screen.getByRole('tab', { name: label }))
  expect(screen.getByText('Orphan content')).toBeTruthy()
  expect(screen.getByRole('tab', { name: 'Variant A' })).toBeTruthy()
})


test('bound and unbound blocks produce identical Outline visibility for the same open version', async () => {
  mount({ root: { props: {} }, content: [block('orphan', 'test', true), block('unbound', null, true)] }, true)
  await screen.findByRole('tab', { name: 'Variant C · not in this test' })
  const editors = document.querySelectorAll<HTMLElement>('.xp-slot-editor')
  for (const [boundLabel, unboundLabel] of [['Original', 'Original'], ['Variant C · not in this test', 'Variant C']]) {
    fireEvent.click(within(editors[0]!).getByRole('tab', { name: boundLabel }))
    fireEvent.click(within(editors[1]!).getByRole('tab', { name: unboundLabel }))
    expect(visibility('orphan')).toEqual(visibility('unbound'))
  }
})


test('sidebar open controls and card clicks update the real Outline; field focus does not', async () => {
  let read!: ReturnType<typeof useGetPuck>
  function Probe() { read = useGetPuck(); return null }
  render(<Puck config={config} data={{ root: { props: {} }, content: [block('two-arm', 'test', true)] }}
    plugins={[experimentOutlinePlugin()]} iframe={{ enabled: false }} ui={{ itemExpanded: { 'two-arm': true }, itemSelector: { index: 0, zone: 'root:default-zone' } }}>
    <Puck.Outline /><Puck.Preview /><div data-testid="sidebar"><Puck.Fields /></div><Probe />
  </Puck>)
  const fields = within(screen.getByTestId('sidebar'))
  const variant = await fields.findByRole('group', { name: 'Variant A' })
  act(() => within(variant).getByRole('textbox').focus())
  expect(visibility('two-arm')).toEqual([true, false, false, false])
  fireEvent.click(within(variant).getByRole('button', { name: 'Show Variant A on the page' }))
  expect(visibility('two-arm')).toEqual([false, true, false, false])
  expect(screen.getByRole('tab', { name: 'Variant A' }).getAttribute('aria-selected')).toBe('true')
  const leftover = fields.getByRole('group', { name: C.outsideTest('Variant C') })
  fireEvent.click(within(leftover).getByRole('button', { name: 'Show Variant C on the page' }))
  expect(visibility('two-arm')).toEqual([false, false, false, true])
  expect(screen.getByRole('tab', { name: C.outsideTest('Variant C') }).getAttribute('aria-selected')).toBe('true')
  act(() => read().dispatch({ type: 'setUi', ui: { isDragging: true } }))
  fireEvent.click(within(variant).getByRole('button', { name: 'Show Variant A on the page' }))
  expect(visibility('two-arm')).toEqual([false, false, false, true])
})
