// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Rail } from '../../../../src/testSurface/surface/test/Rail.js'
import { Section } from '../../../../src/testSurface/surface/test/Section.js'
import { ReadinessBar } from '../../../../src/testSurface/surface/test/ReadinessBar.js'
import { TestName } from '../../../../src/testSurface/surface/test/fields.js'
import { props, preflight } from '../readiness/fixtures.js'

vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const bar = (p = props()) => <ReadinessBar {...p} onHeightChange={() => {}} />

test('rail has six marked jump links and an unmarked Advanced link, a muted advanced item and a clicked-item fallback', () => {
  const p = props({}, { preflight: preflight([{ code: 'no-primary-metric', ok: false }]) })
  render(<Rail test={p.test} />)
  const links = within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('link')
  expect(links.map(link => link.getAttribute('href'))).toEqual(['what', 'versions', 'win', 'who', 'length', 'schedule', 'advanced'].map(id => `#section-${id}`))
  expect(links[0]!.textContent).toContain('✓Complete: ')
  expect(links[2]!.textContent).toContain('!Needs attention: ')
  expect(links[6]!.classList.contains('xp-test-rail-item--advanced')).toBe(true)
  expect(links[0]!.getAttribute('aria-current')).toBe('location')
  fireEvent.click(links[2]!)
  expect(links[2]!.getAttribute('aria-current')).toBe('location')
  expect(links[0]!.hasAttribute('aria-current')).toBe(false)
})
test('rail follows observed sections, disconnects and keeps the active mobile chip in view', () => {
  const observe = vi.fn(), disconnect = vi.fn(), scroll = vi.fn()
  let intersect!: IntersectionObserverCallback
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { intersect = callback }
    observe = observe; disconnect = disconnect
  })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  HTMLElement.prototype.scrollIntoView = scroll
  const p = props()
  const view = render(<><Section test={p.test} sectionId="what">What</Section><Section test={p.test} sectionId="versions">Versions body</Section><Rail test={p.test} /></>)
  expect(observe).toHaveBeenCalledTimes(2)
  act(() => intersect([{ target: document.getElementById('section-versions'), isIntersecting: true, intersectionRatio: .5 }] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver))
  expect(screen.getByRole('link', { name: /^Complete:\s*Versions$/ }).getAttribute('aria-current')).toBe('location')
  expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', inline: 'nearest' })
  act(() => intersect([{ target: document.getElementById('section-versions'), isIntersecting: false, intersectionRatio: 0 }] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver))
  expect(screen.getByRole('link', { name: /^Complete:\s*Versions$/ }).hasAttribute('aria-current')).toBe(true)
  view.unmount(); expect(disconnect).toHaveBeenCalledOnce()
})
test('mobile rail stays visible as a horizontally scrollable chip row at 960px', () => {
  const css = readFileSync(new NodeURL('../../../../src/testSurface/surface/test/testPage.css', import.meta.url), 'utf8')
  const mobile = css.slice(css.indexOf('@media (max-width: 960px)'))
  expect(mobile).toContain('.xp-test-rail-list { flex-direction: row; overflow-x: auto; }')
  expect(mobile).toContain('.xp-test-rail-item { white-space: nowrap; }')
  expect(mobile).not.toMatch(/display:\s*none/)
})
test.each([
  ['draft', ['Start']], ['stopped', ['Start a new round', 'Archive']],
  ['running', ['Pause', 'Add a goal', 'Let more people in', 'Stop']],
  ['decided', ['Make it the content', 'Discard winner']], ['archived', []],
] as const)('readiness bar selects the existing %s action set and ordering', (status, labels) => {
  const p = props({ status, decision: status === 'decided' ? { winnerArm: 'variantA' } : undefined })
  render(bar(p))
  expect(within(screen.getByRole('region', { name: 'Readiness' })).queryAllByRole('button').map(button => button.textContent)).toEqual(labels)
  if (status === 'running') expect(screen.queryByRole('button', { name: /^Start/ })).toBeNull()
})
test('readiness bar links and focuses its blocking section heading; Advanced is collapsed', () => {
  const p = props({}, { preflight: preflight([{ code: 'no-primary-metric', ok: false }]) })
  render(<><Section test={p.test} sectionId="win">Choose a goal</Section><Section test={p.test} sectionId="advanced">Developer controls</Section>{bar(p)}</>)
  const scroll = vi.fn()
  document.getElementById('section-win')!.scrollIntoView = scroll
  // The section states the problem once; the bar only points to it.
  expect(screen.getAllByText('Choose a goal.')).toHaveLength(1)
  expect(screen.getByText('Choose a goal.').closest('#section-win')).not.toBeNull()
  fireEvent.click(screen.getByRole('link', { name: 'Fix 1 thing before you can start' }))
  expect(scroll).toHaveBeenCalledWith({ block: 'start' })
  expect(document.activeElement).toBe(document.getElementById('title-win'))
  expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
  expect((document.getElementById('section-advanced') as HTMLDetailsElement).open).toBe(false)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true)
  expect(screen.getByRole('button', { name: 'Start' }).closest('[title]')?.getAttribute('title')).toBe('Choose a goal.')
})
test('name field retains editing; save state lives in the bar', () => {
  const p = props({}, { saving: 'saving' })
  const view = render(<TestName {...p} />)
  expect(screen.getByLabelText('Test name')).toBeTruthy()
  expect(screen.queryByText('Saving…')).toBeNull()
  view.rerender(bar(p))
  expect(screen.getByText('Saving…')).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true)
  expect(screen.getByRole('button', { name: 'Start' }).closest('[title]')?.getAttribute('title')).toBe('Wait for your changes to save.')
})
test('bar measures wrapped height and releases its resize observer', () => {
  const observe = vi.fn(), disconnect = vi.fn(), height = vi.fn()
  let resize!: ResizeObserverCallback
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { resize = callback } observe = observe; disconnect = disconnect })
  const view = render(<ReadinessBar {...props()} onHeightChange={height} />)
  const node = screen.getByRole('region', { name: 'Readiness' })
  vi.spyOn(node, 'getBoundingClientRect').mockReturnValue({ height: 144 } as DOMRect)
  act(() => resize([], {} as ResizeObserver))
  expect(height).toHaveBeenLastCalledWith(144)
  expect(observe).toHaveBeenCalledWith(node)
  view.unmount(); expect(disconnect).toHaveBeenCalledOnce()
})

test('setup-only clearance does not apply to the results page', () => {
  const css = readFileSync(new NodeURL('../../../../src/testSurface/surface/test/testPage.css', import.meta.url), 'utf8')
  expect(css).toMatch(/\.xp-test-page--setup \{[^}]*padding: 0 0 160px/)
  expect(css).not.toMatch(/\.xp-test-page > \.xp-test-header/)
})

test.each([false, true])('Advanced has no mark or completion announcement in the rail/chip row (mobile: %s) or summary', mobile => {
  vi.stubGlobal('matchMedia', () => ({ matches: mobile }))
  const p = props()
  const view = render(<><Rail test={p.test} /><Section test={p.test} sectionId="advanced">Developer controls</Section></>)
  const advanced = screen.getByRole('link', { name: 'Advanced settings · for developers' })
  expect(advanced.textContent).toBe('Advanced settings · for developers')
  expect(advanced.querySelector('.xp-test-rail-mark')).toBeNull()
  expect(advanced.querySelector('.xp-test-sr-only')).toBeNull()
  const summary = view.container.querySelector('#section-advanced > summary')!
  expect(summary.textContent).toBe('Advanced settings · for developers')
  expect(summary.querySelector('[aria-label]')).toBeNull()
})

test('bar shows its specific read error once, Retry and a visible Start reason', () => {
  const message = "Couldn't check readiness. Try again."
  const view = render(bar(props({}, { preflightError: message })))
  expect(screen.getAllByText(message)).toHaveLength(1)
  expect(screen.getAllByRole('alert')).toHaveLength(1)
  expect(view.container.querySelector('.xp-save-status')?.contains(screen.getByText(message))).toBe(true)
  expect(screen.getByText("Couldn't check readiness. Try again.")).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true)
})

test.each([
  [{}, true],
  [{ saving: 'error' as const, stale: true }, false],
  [{ preflightError: 'Offline' }, false],
])('readiness separator requires content on both sides: %j', (state, separator) => {
  const view = render(bar(props({}, state)))
  expect(Boolean(view.container.querySelector('.xp-readiness__separator'))).toBe(separator)
})


test('blocking cards and chips have danger marks; completed sections only have rail marks and unloaded sections stay neutral', () => {
  const p = props({}, { preflight: preflight([{ code: 'no-primary-metric', ok: false }]) })
  const view = render(<><Section test={p.test} sectionId="win">Goal</Section><Section test={p.test} sectionId="what">Page</Section><Rail test={p.test} /></>)
  expect(document.getElementById('section-win')?.classList.contains('xp-ui-section--blocked')).toBe(true)
  expect(screen.getByLabelText('Needs attention').textContent).toBe('!')
  expect(document.querySelector('#section-what .xp-ui-section-complete')).toBeNull()
  expect(document.querySelector('.xp-test-rail-mark--done')?.textContent).toBe('✓')
  expect(document.querySelector('.xp-test-rail-mark--blocked')?.textContent).toBe('!')
  expect(document.querySelector('.xp-test-blocker')?.classList.contains('xp-ui-error')).toBe(true)
  view.rerender(<Section test={{ ...p.test, preflight: null }} sectionId="win">Goal</Section>)
  expect(document.querySelector('.xp-ui-section--blocked, .xp-ui-section--complete')).toBeNull()
})
test('the bar counts the section problems in one link, and leaves goal notes to the goal section', () => {
  const p = props({}, { preflight: preflight([
    { code: 'no-placements', ok: false }, { code: 'empty-slot', ok: false },
    { code: 'no-primary-metric', ok: false }, { code: 'no-planned-duration', ok: false },
  ]) })
  const message = 'Heads up: the click goal “Sign up” is outside this test’s block. The test can still start.'
  p.test.preflight!.goalNotes = [{ metricId: 1, message }, { metricId: 1, message }]
  render(bar(p))
  const region = within(screen.getByRole('region', { name: 'Readiness' }))
  expect(region.getAllByRole('link').map(link => link.textContent)).toEqual(['Fix 4 things before you can start'])
  expect(document.querySelector('.xp-readiness__blockers')).toBeNull()
  expect(region.queryByText(message)).toBeNull()
})

test('field validation errors override completed marks, including Advanced', () => {
  const p = props({}, { errors: { 'metrics.primary': 'Choose another goal.', 'analysis.cuped': 'Check this setting.' } })
  render(<><Section test={p.test} sectionId="win">Goal</Section><Section test={p.test} sectionId="advanced">Settings</Section><Rail test={p.test} />{bar(p)}</>)
  expect(document.getElementById('section-win')?.classList.contains('xp-ui-section--blocked')).toBe(true)
  expect(document.getElementById('section-advanced')?.classList.contains('xp-ui-section--blocked')).toBe(true)
  expect(screen.getByText('Fix the highlighted fields in What counts as a win.')).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true)
})
test('when everyone already takes part, the participation action is left out', () => {
  render(bar(props({ status: 'running', allocation: 100 })))
  expect(screen.queryByText('Everyone already takes part.')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Let more people in' })).toBeNull()
})


test('an optional untouched audience section has no status mark on the card', () => {
  const p = props()
  render(<Section test={p.test} sectionId="who">Audience</Section>)
  expect(document.querySelector('.xp-ui-section--complete, .xp-ui-section--blocked')).toBeNull()
  expect(screen.queryByLabelText('Incomplete')).toBeNull()
})

test('general save failures explain reload without pretending a field is invalid', () => {
  render(bar(props({}, { saving: 'error', errors: { _section: 'Network unavailable.' } })))
  expect(screen.getByText("Couldn't save the test. Reload to check its saved settings before starting.")).toBeTruthy()
  expect(screen.queryByText(/Fix the highlighted fields/)).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true)
})

test('stale pending edits ask for Reload instead of waiting for an impossible save', () => {
  render(bar(props({}, { stale: true, hasUnsaved: true, saving: 'error', errors: { _section: 'This test changed.' } })))
  expect(screen.getByText('Reload to see the latest settings and discard your unfinished edits.')).toBeTruthy()
  expect(screen.queryByText('Wait for your changes to save.')).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true)
})

test.each(['running', 'decided', 'archived'] as const)('%s keeps section and rail marks neutral or successful in admin and embedded mounts', status => {
  for (const embedded of [false, true]) {
    const p = props({ status }, { preflight: preflight([{ code: 'no-primary-metric', ok: false }]), errors: { 'metrics.primary': 'Choose a goal.' } })
    const view = render(<div className={embedded ? 'xp-configure-panel' : 'xp-test-surface'}><Section test={p.test} surface={p.surface} sectionId="win">Goal</Section><Rail test={p.test} /></div>)
    expect(view.container.querySelector('.xp-ui-section--blocked, .is-blocked, .xp-test-blocker, .xp-test-rail-mark--blocked')).toBeNull()
    expect(view.container.textContent).not.toContain('Needs attention')
    view.unmount()
  }
})

test('Advanced renders its blocking sentence inside the disclosure', () => {
  const p = props({}, { errors: { 'analysis.cuped': 'Check this setting.' } })
  const view = render(<Section test={p.test} sectionId="advanced">Settings</Section>)
  expect(view.container.querySelector('details .xp-test-blocker')?.textContent).toContain('Fix the highlighted fields in Advanced settings · for developers.')
})
