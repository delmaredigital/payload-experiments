// @vitest-environment jsdom
import '../../../_helpers/popover.js'
import { changeField, openSelect } from '../../../_helpers/select.js'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL as NodeURL } from 'node:url'
import type { SectionProps, SurfaceProps, TestDocApi } from '../../../../src/testSurface/surface/contracts.js'
import type { TestDocument } from '../../../../src/testSurface/surface/testDocument.model.js'
import { defaultArms } from '../../../../src/testSurface/arms/arms.model.js'
import { TestPage } from '../../../../src/admin/surface/test/TestPage.js'
import { Hypothesis, TestName, SelectEdit, CheckboxList } from '../../../../src/testSurface/surface/test/fields.js'
import { VersionsSection } from '../../../../src/testSurface/surface/test/VersionsSection.js'
import { LengthSection } from '../../../../src/testSurface/surface/test/LengthSection.js'
import { jumpToSection } from '../../../../src/testSurface/surface/test/jumpToSection.js'
import { AdvancedSection } from '../../../../src/testSurface/surface/test/AdvancedSection.js'
import { TargetingSection } from '../../../../src/testSurface/surface/test/TargetingSection.js'
import { GoalSection } from '../../../../src/testSurface/surface/test/GoalSection.js'
import { COHORT_EDITOR } from '../../../../src/testSurface/copy/cohorts.js'
import { METRICS_COPY } from '../../../../src/testSurface/copy/metrics.js'
import { pageParts } from '../../../../src/testSurface/surface/test/pageParts.js'
import { pageBlockParts } from '../../../../src/testSurface/surface/pageBlock/parts.js'
import { EDITABLE_BY_STATUS } from '../../../../src/collections/experiments/editability.js'
import { classifyReadinessRead } from '../../../../src/testSurface/readinessRead.js'
import { lockedReason } from '../../../../src/testSurface/lockedNotice.model.js'
import { LOCKED_MESSAGES } from '../../../../src/testSurface/copy/common.js'
import { TEST_PAGE } from '../../../../src/testSurface/copy/testPage.js'

vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())
const hook = vi.hoisted(() => vi.fn())
vi.mock('../../../../src/testSurface/surface/useTestDocument.js', () => ({ useTestDocument: hook }))
vi.mock('../../../../src/testSurface/surface/readiness/parts.js', () => ({ readinessParts: {
  Banner: () => null, SaveStatus: () => null,
  sectionDone: () => ({ what: false, versions: false, win: false, who: true, length: false, advanced: true }),
} }))
vi.mock('../../../../src/testSurface/surface/setting/parts.js', () => ({ settingParts: { Binding: () => null, VersionContent: () => null } }))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const doc = (partial: Partial<TestDocument> = {}): TestDocument => ({ id: 1, name: 'Welcome test', slug: 'welcome', status: 'draft', kind: 'block', unitType: 'visitor', arms: defaultArms('block'), allocation: 100, exposurePolicy: 'render', analysis: { plannedDurationDays: 28, minExposuresPerArm: 200 }, ...partial })
const surface: SurfaceProps = { adminRoute: '/cms', apiRoute: '/cms-api', canManage: true, canReadResults: true, isAdmin: true, flagPoints: [], attributeKeys: { country: { type: 'string', values: ['US', 'CA'] }, path: { type: 'string' }, age: { type: 'number' }, member: { type: 'boolean' } }, metricSources: [{ id: 'signup', label: 'Signups', kind: 'binomial', keyedBy: 'visitor', clientWritable: true }] }
function props(partial: Partial<TestDocument> = {}): SectionProps {
  return { surface, test: { doc: doc(partial), preflight: { checks: [], placements: [], baseline: null, trafficPerDay: null, estimate: null }, preflightError: null, preflightPending: false,
    hasUnsaved: false, stale: false, loadState: 'ready', saving: 'saved', errors: {}, chosenPages: {}, trackDraft: vi.fn(), choosePage: vi.fn(async () => {}), stage: vi.fn(() => true), commit: vi.fn(async () => {}), reload: vi.fn(async () => {}), refreshPreflight: vi.fn(async () => {}) } }
}
function blurChange(label: string, value: string) {
  const input = screen.getByLabelText(label, { selector: 'input, textarea, button' })
  changeField(input, { target: { value } }); fireEvent.blur(input)
}
const metricsFetch = () => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ docs: [{ id: 1, name: 'Registered', source: 'signup' }, { id: 2, name: 'Completed', source: 'signup' }], hasNextPage: false }) })))

test.each([7, 'goal-uuid'])('returning with goal %s saves its API id exactly once and removes only the goal param', async id => {
  window.history.replaceState(null, '', '/cms/experiments/test?goal=' + id + '&locale=en#section-win')
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ docs: [{ id, name: 'New goal', source: 'signup' }] }) })))
  const p = props({ metrics: { primary: null, guardrails: [2], secondary: [3] } })
  const view = render(<GoalSection {...p} />)
  await waitFor(() => expect(p.test.stage).toHaveBeenCalledWith({ metrics: { primary: id, guardrails: [2], secondary: [3] } }))
  view.rerender(<GoalSection {...p} />)
  expect(p.test.stage).toHaveBeenCalledOnce()
  expect(p.test.commit).toHaveBeenCalledOnce()
  expect(window.location.search).toBe('?locale=en')
  expect(window.location.hash).toBe('#section-win')
  window.history.replaceState(null, '', '/')
})
test.each(['running', 'decided', 'archived'] as const)('returned goals do not edit a %s test and clear the param', async status => {
  window.history.replaceState(null, '', '/cms/experiments/test?goal=2')
  metricsFetch()
  const p = props({ status, metrics: { primary: 1 } })
  render(<GoalSection {...p} />)
  await waitFor(() => expect(window.location.search).toBe(''))
  expect(p.test.stage).not.toHaveBeenCalled()
  expect(p.test.commit).not.toHaveBeenCalled()
  expect(screen.getByText('Manage goals').getAttribute('href')).toBe('/cms/collections/xp-metrics')
  window.history.replaceState(null, '', '/')
})

test('the setup header shows the kind and routine statuses as plain text, and keeps a badge only for Paused and Needs attention', () => {
  metricsFetch()
  hook.mockReturnValue(props({ status: 'running' }).test)
  const view = render(<TestPage id={1} surface={surface} />)
  const title = view.container.querySelector('.xp-test-setup-shell .xp-tests-shell-title')!
  expect(title.querySelector('.xp-tests-kind')?.textContent).toBe('Page block')
  expect(title.querySelector('.xp-ui-status--running')).not.toBeNull()
  // The same status line as the results header: one evenly spaced separator, and kind and status
  // wrap as one unit, so "· Running" never lands alone on a phone.
  const meta = title.querySelector('.xp-results-status')!
  const separator = meta.querySelector('.xp-tests-kind + .xp-results-status-separator')!
  expect(separator.textContent).toBe('·')
  expect(separator.getAttribute('aria-hidden')).toBe('true')
  expect(separator.nextElementSibling?.classList.contains('xp-ui-status--running')).toBe(true)
  const css = readFileSync(fileURLToPath(new NodeURL('../../../../src/admin/surface/surface.css', import.meta.url)), 'utf8')
  expect(css).toMatch(/\.xp-results-status \{[^}]*gap: var\(--xp-space-2\);[^}]*white-space: nowrap/)
  // No second, pseudo-element separator that hugs the kind.
  expect(css).not.toContain("content: '·'")
})
test('page load states are clear and the ready view has stacked anchored sections', async () => {
  metricsFetch()
  const p = props()
  hook.mockReturnValue({ ...p.test, doc: null, loadState: 'loading' })
  const view = render(<TestPage id={1} surface={surface} />)
  // One skeleton in the page's shape: the section rail and section cards; the words are for screen readers.
  expect(screen.getByRole('status').textContent).toBe('Loading test…')
  expect(screen.getByRole('status').className).toBe('xp-ui-sr-only')
  const skeleton = view.container.querySelector('.xp-test-page--setup [data-skeleton] > .xp-test-layout')!
  expect(skeleton.querySelectorAll('.xp-test-rail .xp-test-rail-item > .xp-ui-skeleton-bar')).toHaveLength(7)
  const cards = skeleton.querySelectorAll('.xp-test-content > .xp-ui-section')
  expect(cards).toHaveLength(3)
  for (const card of cards) expect(card.querySelector('.xp-ui-section-head > .xp-ui-skeleton-bar--mark + .xp-ui-skeleton-bar--title')).not.toBeNull()
  // No stand-in "Test" title or crumb while the name loads.
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  expect(view.container.querySelector('.xp-tests-shell-title > .xp-ui-skeleton-bar--display')).not.toBeNull()
  const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
  expect(within(breadcrumb).getByRole('link', { name: 'Tests' }).getAttribute('href')).toBe('/cms/collections/xp-experiments')
  expect(breadcrumb.textContent).toBe('Tests›')
  expect(breadcrumb.querySelector('li:last-child > .xp-ui-skeleton-bar')).not.toBeNull()
  for (const [status, message] of [[403, "You don't have access to this test."], [404, 'This test no longer exists.'], [400, "Couldn't load this test."], [501, "Couldn't load this test."], [401, 'Your session has expired. Sign in again.'], [503, "Couldn't load this test."]] as const) {
    // A readiness refusal can decide the page state after the document loaded.
    const preflightRead = classifyReadinessRead(status, undefined, 1, { kind: status === 403 ? 'readiness' : 'document' })
    hook.mockReturnValue({ ...p.test, doc: null, loadState: preflightRead.loadState, preflightRead })
    view.rerender(<TestPage id={1} surface={surface} />)
    expect(screen.getByText(message)).toBeTruthy()
  }
  fireEvent.click(screen.getByText('Try again')); expect(p.test.reload).toHaveBeenCalledOnce()
  p.test.preflightRead = classifyReadinessRead(200, p.test.preflight)
  hook.mockReturnValue(p.test); view.rerender(<TestPage id={1} surface={surface} />)
  expect(hook).toHaveBeenLastCalledWith(1, { apiRoute: '/cms-api', contentLocale: undefined, enabled: true, onDocument: undefined, onPreflight: undefined, requestPreflight: undefined })
  for (const id of ['what', 'versions', 'win', 'who', 'length', 'advanced']) expect(view.container.querySelector(`#section-${id}`)).toBeTruthy()
  expect(screen.queryByRole('tab')).toBeNull()
  const what = view.container.querySelector('#section-what')!
  expect(within(what as HTMLElement).getByLabelText('Test name')).toBe(view.container.querySelector('.xp-test-content input'))
  expect(view.container.querySelector('.xp-test-header')).toBeNull()
  await waitFor(() => expect(screen.getAllByText('Registered').length).toBeGreaterThan(0))
})
test('version fields use the saved control label and preserve an edit across a rename', () => {
  const p = props()
  p.test.mountDraft = () => undefined
  vi.mocked(p.test.trackDraft).mockImplementation((key, draft) => {
    if (draft) p.test.fieldDrafts = { ...p.test.fieldDrafts, [key]: draft }
  })
  const view = render(<VersionsSection {...p} parts={pageBlockParts} />)
  changeField(screen.getByLabelText('Original: Version label'), { target: { value: 'My edit' } })
  p.test.doc = { ...p.test.doc!, arms: p.test.doc!.arms.map(arm => arm.kind === 'control' ? { ...arm, label: 'Control' } : arm) }
  view.rerender(<VersionsSection {...p} parts={pageBlockParts} />)
  expect(screen.getByLabelText('Control: Version label')).toHaveProperty('value', 'My edit')
  expect(screen.getByLabelText('Control: Share (%)')).toBeTruthy()
  expect(screen.queryByLabelText(/^Original:/)).toBeNull()
})
test('header and hypothesis save on blur or Enter, never on typing', () => {
  const p = props()
  render(<><TestName {...p} /><Hypothesis {...p} /></>)
  const name = screen.getByLabelText('Test name')
  name.focus(); changeField(name, { target: { value: 'New title' } })
  expect(p.test.stage).not.toHaveBeenCalled()
  fireEvent.keyDown(name, { key: 'Enter' })
  expect(p.test.stage).toHaveBeenLastCalledWith({ name: 'New title' })
  const hypothesis = screen.getByLabelText('Why are you testing this? (optional)')
  changeField(hypothesis, { target: { value: 'We believe' } })
  expect(p.test.commit).toHaveBeenCalledOnce()
  fireEvent.blur(hypothesis)
  expect(p.test.stage).toHaveBeenLastCalledWith({ hypothesis: 'We believe' })
})
test.each(['draft', 'stopped'] as const)('%s versions keep keys fixed, preview shares locally, and commit current whole rows', status => {
  const p = props({ status })
  const view = render(<VersionsSection {...p} parts={pageBlockParts} />)
  const weight = screen.getByLabelText('Original: Share (%)')
  changeField(weight, { target: { value: '40' } })
  expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Original 40%')
  expect(p.test.stage).not.toHaveBeenCalled()
  // A server refusal changed another value before this blur. Rebuild from that current doc.
  p.test.doc = { ...p.test.doc!, arms: p.test.doc!.arms.map(a => ({ ...a, label: a.key === 'variantA' ? 'Server label' : a.label })) }
  view.rerender(<VersionsSection {...p} parts={pageBlockParts} />)
  fireEvent.blur(weight)
  expect(p.test.stage).toHaveBeenLastCalledWith({ arms: [{ ...p.test.doc.arms[0], weight: 40 }, { ...p.test.doc.arms[1], weight: 60 }] })
  expect(screen.queryByLabelText(/key/i)).toBeNull()
  p.test.doc = { ...p.test.doc, arms: p.test.doc.arms.map((arm, i) => ({ ...arm, weight: i ? 60 : 40 })) }
  view.rerender(<VersionsSection {...p} parts={pageBlockParts} />)
  fireEvent.click(screen.getByText('Split evenly'))
  expect(p.test.stage).toHaveBeenLastCalledWith({ arms: p.test.doc.arms.map(arm => ({ ...arm, weight: 50 })) })
  fireEvent.click(screen.getByText('Add a version'))
  const arms = vi.mocked(p.test.stage).mock.lastCall?.[0].arms
  expect(arms?.[2]).toMatchObject({ key: 'variantB', slot: 'variantB' })
})
test('allocation saves on release and keyboard release, not change', () => {
  const p = props()
  render(<VersionsSection {...p} parts={pageBlockParts} />)
  const slider = screen.getByRole('slider')
  changeField(slider, { target: { value: '60' } })
  expect(slider.getAttribute('aria-valuetext')).toBe('60%')
  expect(screen.queryByText('60%')).toBeNull()
  expect(screen.getByText(/^60% of visitors/)).toBeTruthy()
  expect(p.test.stage).not.toHaveBeenCalled()
  fireEvent.pointerUp(slider)
  expect(p.test.stage).toHaveBeenLastCalledWith({ allocation: 60 })
  fireEvent.blur(slider)
  expect(p.test.stage).toHaveBeenCalledTimes(1)
  changeField(slider, { target: { value: '61' } }); fireEvent.keyUp(slider, { key: 'ArrowRight' })
  expect(p.test.stage).toHaveBeenLastCalledWith({ allocation: 61 })
})
test('running sections show read-only values and the exact lock reason', async () => {
  metricsFetch()
  const p = props({ status: 'running' })
  render(<><VersionsSection {...p} parts={pageBlockParts} /><LengthSection {...p} /><AdvancedSection {...p} /><TargetingSection {...p} /><GoalSection {...p} /><TestName {...p} /></>)
  expect(screen.queryByRole('slider')).toBeNull()
  expect(screen.queryByLabelText('Original: Share (%)')).toBeNull()
  expect(screen.getByText('Original 50%')).toBeTruthy()
  expect(screen.queryByLabelText('Planned length (days)')).toBeNull()
  expect(screen.queryByLabelText('Main goal')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add a version' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Remove version' })).toBeNull()
  const versionsSection = document.querySelector<HTMLElement>('#section-versions')!
  const notice = within(versionsSection).queryByText(lockedReason('running', 'arms', EDITABLE_BY_STATUS)!)
  expect(notice).toBeNull()
  expect(p.test.stage).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.getByText('Main goal')).toBeTruthy())
})
test('archived name is read-only and the analysis method is hidden for non-admins', () => {
  const p = props({ status: 'archived' }); p.surface = { ...surface, isAdmin: false }
  render(<><TestName {...p} /><AdvancedSection {...p} /></>)
  expect(screen.queryByLabelText('Test name')).toBeNull()
  expect(screen.getByText('Welcome test')).toBeTruthy()
  expect(screen.queryByText('Analysis method')).toBeNull()
  expect(screen.getByText('CUPED')).toBeTruthy()
  expect(p.test.stage).not.toHaveBeenCalled()
})
test('whole-page versions edit addresses without overwriting the current other rows; holdout has no address', () => {
  const p = props({ kind: 'page', exposurePolicy: 'pageview', arms: [...defaultArms('page'), { key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 0 }] })
  const view = render(<><pageParts.Binding {...p} /><pageParts.VersionContent {...p} armIndex={1} /><pageParts.VersionContent {...p} armIndex={2} /></>)
  expect(screen.getByText('Each version is a whole page at its own address.')).toBeTruthy()
  const input = screen.getByLabelText('Variant A: Page address')
  changeField(input, { target: { value: '/new' } })
  expect(p.test.stage).not.toHaveBeenCalled()
  p.test.doc = { ...p.test.doc!, arms: p.test.doc!.arms.map(a => ({ ...a, weight: a.key === 'control' ? 60 : a.key === 'variantA' ? 40 : 0 })) }
  view.rerender(<><pageParts.Binding {...p} /><pageParts.VersionContent {...p} armIndex={1} /><pageParts.VersionContent {...p} armIndex={2} /></>)
  fireEvent.blur(input)
  expect(p.test.stage).toHaveBeenCalledWith({ arms: p.test.doc.arms.map((a, i) => i === 1 ? { ...a, pageTarget: '/new' } : a) })
  expect(screen.queryByLabelText('Holdout: Page address')).toBeNull()
})
test('readiness discovering a page collection leaves an unfinished address in place', () => {
  const p = props({ kind: 'page', exposurePolicy: 'pageview', arms: defaultArms('page') })
  p.surface = { ...p.surface, pageCollections: [{ slug: 'pages', label: 'Pages', contentChecks: true }] }
  p.test.mountDraft = () => undefined
  vi.mocked(p.test.trackDraft).mockImplementation((key, draft) => {
    const drafts = { ...p.test.fieldDrafts }
    if (draft) drafts[key] = draft
    else delete drafts[key]
    p.test.fieldDrafts = drafts
  })
  const view = render(<pageParts.VersionContent {...p} armIndex={1} />)
  const address = screen.getByLabelText<HTMLInputElement>('Variant A: Page address')
  changeField(address, { target: { value: '/typed' } })
  p.test.preflight!.pagePlacements = [{ arm: 'variantA', path: '', id: null, collection: 'pages', published: false }]
  view.rerender(<pageParts.VersionContent {...p} armIndex={1} />)
  expect(screen.getByLabelText('Variant A: Page address')).toBe(address)
  expect(address.value).toBe('/typed')
  fireEvent.keyDown(address, { key: 'Escape' })
  view.rerender(<pageParts.VersionContent {...p} armIndex={1} />)
  expect(screen.queryByLabelText('Variant A: Page address')).toBeNull()
  expect(p.test.stage).not.toHaveBeenCalled()
})
test('block placement links and slot readiness distinguish each page and group', () => {
  const p = props()
  p.test.preflight!.placements = [{ collection: 'pages', id: 1, title: 'Landing', editorUrl: '/edit/page', detail: 'Published', ok: true, slots: { control: 1, variantA: 0, variantB: 0, variantC: 0 } }]
  render(<><pageBlockParts.Binding {...p} /><pageBlockParts.VersionContent {...p} armIndex={0} /><pageBlockParts.VersionContent {...p} armIndex={1} /></>)
  expect(screen.getByText('Page: Landing')).toBeTruthy()
  expect(screen.getByText('Open page').getAttribute('href')).toBe('/edit/page')
  expect(screen.getByText('Content ready')).toBeTruthy(); expect(screen.getByText('Empty')).toBeTruthy()
})
test('suggestion Apply and reach blur preserve current analysis and write both suggestion fields', () => {
  const p = props({ exposurePolicy: 'viewport' })
  p.test.preflight!.estimate = { weeks: 3, plannedDurationDays: 21, sequentialTuningParameter: 500, feasible: true }
  const view = render(<LengthSection {...p} />)
  expect((screen.getByLabelText('About how many people will see this per day? (required)') as HTMLInputElement).required).toBe(true)
  const reach = screen.getByLabelText('About how many people will see this per day? (required)')
  changeField(reach, { target: { value: '100' } })
  expect(p.test.stage).not.toHaveBeenCalled()
  p.test.doc = { ...p.test.doc!, analysis: { ...p.test.doc!.analysis, cuped: 'off' } }
  view.rerender(<LengthSection {...p} />); fireEvent.blur(reach)
  expect(p.test.stage).toHaveBeenLastCalledWith({ analysis: { ...p.test.doc.analysis, reachPerDay: 100 } })
  fireEvent.click(screen.getByText('Apply'))
  expect(p.test.stage).toHaveBeenLastCalledWith({ analysis: { ...p.test.doc.analysis, plannedDurationDays: 21, sequentialTuningParameter: 500 } })
  p.test.doc.analysis!.plannedDurationDays = 21; view.rerender(<LengthSection {...p} />)
  expect(screen.queryByText('Apply')).toBeNull()
})
test('Advanced select and number commits preserve current analysis and immutable values stay text', () => {
  const p = props()
  const view = render(<AdvancedSection {...p} />)
  changeField(screen.getByRole('combobox', { name: 'CUPED' }), { target: { value: 'off' } })
  expect(p.test.stage).toHaveBeenLastCalledWith({ analysis: { ...p.test.doc!.analysis, cuped: 'off' } })
  p.test.doc = { ...p.test.doc!, analysis: { ...p.test.doc!.analysis, cuped: 'off', reachPerDay: 90 } }
  view.rerender(<AdvancedSection {...p} />)
  blurChange('Minimum people per version', '300')
  expect(p.test.stage).toHaveBeenLastCalledWith({ analysis: { ...p.test.doc.analysis, minExposuresPerArm: 300 } })
  expect((screen.getByLabelText('Sequential tuning parameter') as HTMLInputElement).placeholder).toBe('Automatic (5,000)')
  expect((screen.getByLabelText('Attribution window (hours)') as HTMLInputElement).placeholder).toBe("Use each goal's window")
  expect(screen.queryByLabelText('Slug')).toBeNull()
  expect(screen.getByText('welcome')).toBeTruthy()
})
test('audience controls use typed values, word comparisons and current whole rules', () => {
  const p = props({ targeting: [{ attribute: 'age', op: 'gte', value: 18 }] })
  const view = render(<TargetingSection {...p} />)
  expect((screen.getByLabelText('Value') as HTMLInputElement).type).toBe('number')
  expect(screen.getByText('is at least', { selector: 'button > span:first-child' })).toBeTruthy()
  changeField(screen.getByLabelText('Value'), { target: { value: '21' } })
  expect(p.test.stage).not.toHaveBeenCalled()
  p.test.doc = { ...p.test.doc!, targeting: [...p.test.doc!.targeting!, { attribute: 'member', op: 'eq', value: true }] }
  view.rerender(<TargetingSection {...p} />)
  fireEvent.blur(screen.getAllByLabelText('Value')[0]!)
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'age', op: 'gte', value: 21 }, p.test.doc.targeting![1]] })
})
test('empty list audience rule shows the model hint', () => {
  const p = props({ targeting: [{ attribute: 'country', op: 'in', value: [] }] })
  render(<TargetingSection {...p} />)
  expect(within(screen.getByRole('group', { name: 'Value' })).getAllByRole('checkbox')).toHaveLength(2)
  expect(screen.queryByRole('textbox', { name: 'Value' })).toBeNull()
  expect(screen.getByText("Add at least one value — an empty list can't be saved.")).toBeTruthy()
})
test('a locked goal section reads plainly: no lock hint of its own and no instruction for choosing roles', async () => {
  metricsFetch()
  const p = props({ status: 'running', startedAt: '2026-01-01T00:00:00.000Z', metrics: { primary: 1, guardrails: [], secondary: [2] } })
  render(<GoalSection {...p} />)
  await waitFor(() => expect(screen.getAllByText('Registered').length).toBeGreaterThan(0))
  expect(screen.queryByText(LOCKED_MESSAGES.runningMetrics)).toBeNull()
  expect(document.querySelector('#section-win .xp-section-lock')).toBeNull()
  expect(screen.queryByText(TEST_PAGE.otherGoalsHelp)).toBeNull()
  expect(screen.getByText('Other goals · 1')).toBeTruthy()
})
test('goal warnings sit under the goal they concern in What counts as a win', async () => {
  metricsFetch()
  const p = props({ metrics: { primary: 1, guardrails: [], secondary: [2] } })
  p.test.preflight!.checks = [{ code: 'goal-in-some-versions', ok: true, warning: true, detail: [{ metricId: 1, name: 'Registered' }] }]
  p.test.preflight!.goalNotes = [{ metricId: 1, message: 'Main goal is outside the block.' }, { metricId: 2, message: 'Completed is outside the block.' }]
  render(<GoalSection {...p} />)
  await waitFor(() => expect(screen.getAllByText('Registered').length).toBeGreaterThan(0))
  const other = screen.getByText('Other goals · 1').closest('details')!
  const primaryNote = screen.getByText('Main goal is outside the block.')
  expect(primaryNote.className).toBe('xp-readiness__warning')
  expect(other.contains(primaryNote)).toBe(false)
  expect(screen.getByText(/Registered appears in some versions but not all/)).toBeTruthy()
  const otherNote = within(other).getByText('Completed is outside the block.')
  // The note follows its goal's role picker.
  expect(otherNote.previousElementSibling?.textContent).toContain('Completed')
})
test('goals load via the host API and preserve the current metrics group on selection', async () => {
  metricsFetch()
  const p = props({ metrics: { primary: 1, guardrails: [], secondary: [] } })
  p.test.preflight!.baseline = { metricId: 1, value: .032, days: 28 }
  const view = render(<GoalSection {...p} />)
  await waitFor(() => expect(screen.getAllByText('Registered').length).toBeGreaterThan(0))
  expect(fetch).toHaveBeenCalledWith('/cms-api/xp-metrics?depth=0&limit=100&page=1', expect.objectContaining({ credentials: 'include' }))
  expect(screen.getByText('Registered: Over the last 28 days: 3.2%')).toBeTruthy()
  expect(screen.getByText('Other goals (optional)').closest('details')?.querySelector('label')?.textContent).toBe('Completed')
  p.test.doc = { ...p.test.doc!, metrics: { primary: 1, guardrails: [], secondary: [2] } }
  view.rerender(<GoalSection {...p} />)
  changeField(screen.getByRole('combobox', { name: 'Main goal' }), { target: { value: '' } })
  expect(p.test.stage).toHaveBeenLastCalledWith({ metrics: { primary: null, guardrails: [], secondary: [2] } })
  expect(screen.getByText('Manage goals').getAttribute('href')).toBe('/cms/collections/xp-metrics?return=1')
})
test('save refusals render inline', () => {
  const p = props()
  p.test.errors = { 'arms.1.label': 'Choose another label.', allocation: 'Refused share.' }
  render(<VersionsSection {...p} parts={pageBlockParts} />)
  expect(screen.getByText('Choose another label.')).toBeTruthy()
  expect(screen.getByText('Refused share.')).toBeTruthy()
})

test.each([1, 'uuid-goal'])('goal choices preserve original ids (%s), and reselecting is a no-op', async id => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ docs: [{ id, name: 'Selected goal', source: 'signup' }] }) })))
  const p = props({ metrics: { primary: null, guardrails: [], secondary: [] } })
  const view = render(<GoalSection {...p} />)
  await waitFor(() => expect(screen.getAllByText('Selected goal').length).toBeGreaterThan(0))
  changeField(screen.getByRole('combobox', { name: 'Main goal' }), { target: { value: String(id) } })
  expect(p.test.stage).toHaveBeenLastCalledWith({ metrics: { primary: id, guardrails: [], secondary: [] } })
  p.test.doc!.metrics!.primary = id
  view.rerender(<GoalSection {...p} />)
  changeField(screen.getByRole('combobox', { name: 'Main goal' }), { target: { value: String(id) } })
  expect(p.test.stage).toHaveBeenCalledTimes(1)
  expect(p.test.commit).toHaveBeenCalledTimes(1)
})
test.each(['in', 'nin'] as const)('fixed-list %s targeting checkboxes keep current rules and save arrays', op => {
  const p = props({ targeting: [{ attribute: 'country', op, value: [] }] })
  const view = render(<TargetingSection {...p} />)
  fireEvent.click(screen.getByRole('checkbox', { name: 'US' }))
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'country', op, value: ['US'] }] })
  ;(p.test.doc!.targeting![0] as import('../../../../src/types/contracts.js').TargetingRule).value = ['US']
  view.rerender(<TargetingSection {...p} />)
  p.test.doc!.targeting!.push({ attribute: 'age', op: 'gte', value: 18 })
  fireEvent.click(screen.getByRole('checkbox', { name: 'CA' }))
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'country', op, value: ['US', 'CA'] }, { attribute: 'age', op: 'gte', value: 18 }] })
  ;(p.test.doc!.targeting![0] as import('../../../../src/types/contracts.js').TargetingRule).value = 'US, CA'
  view.rerender(<TargetingSection {...p} />)
  expect((screen.getByRole('checkbox', { name: 'CA' }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'CA' }))
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'country', op, value: ['US'] }, { attribute: 'age', op: 'gte', value: 18 }] })
  p.test.doc!.status = 'running'
  view.rerender(<TargetingSection {...p} />)
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.getByText('US, CA')).toBeTruthy()
})
test('free-text in targeting renders chips, keeps current rules and saves arrays', () => {
  const p = props({ kind: 'flag', targeting: [{ attribute: 'path', op: 'in', value: [] }] })
  const view = render(<TargetingSection {...p} />)
  changeField(screen.getByRole('textbox', { name: 'Value' }), { target: { value: 'US' } })
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Value' }), { key: 'Enter' })
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'path', op: 'in', value: ['US'] }] })
  ;(p.test.doc!.targeting![0] as import('../../../../src/types/contracts.js').TargetingRule).value = ['US']
  view.rerender(<TargetingSection {...p} />)
  p.test.doc!.targeting!.push({ attribute: 'age', op: 'gte', value: 18 })
  changeField(screen.getByRole('textbox', { name: 'Value' }), { target: { value: 'CA' } })
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Value' }), { key: 'Enter' })
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'path', op: 'in', value: ['US', 'CA'] }, { attribute: 'age', op: 'gte', value: 18 }] })
})
test('read-only goals show None selected or a neutral label while goals are unavailable, never raw ids', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unavailable') }))
  const p = props({ status: 'running', metrics: { primary: null, guardrails: [] } })
  const view = render(<GoalSection {...p} />)
  expect(screen.getAllByText('None selected')).toHaveLength(1)
  p.test.doc!.metrics = { primary: 12345, guardrails: ['missing-uuid'] }
  view.rerender(<GoalSection {...p} />)
  expect(screen.getAllByText('Goal details unavailable')).toHaveLength(2)
  expect(screen.queryByText('A goal that no longer exists')).toBeNull()
  expect(screen.queryByText('12345')).toBeNull()
  expect(screen.queryByText('missing-uuid')).toBeNull()
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
})
test('reach without a primary goal shows the choose-a-goal hint and the right required label', () => {
  const p = props()
  const view = render(<LengthSection {...p} />)
  expect(screen.getByText('Enter a daily number to get a suggested length. 4 weeks is a safe default.')).toBeTruthy()
  expect(screen.getByLabelText('About how many people will see this per day?').hasAttribute('required')).toBe(false)
  p.test.doc!.analysis!.reachPerDay = 100
  view.rerender(<LengthSection {...p} />)
  expect(screen.queryByText(/Enter a daily number/)).toBeNull()
  expect(screen.getByText('Choose a goal to get a suggestion.')).toBeTruthy()
  for (const exposurePolicy of ['manual', 'viewport'] as const) {
    p.test.doc!.exposurePolicy = exposurePolicy
    view.rerender(<LengthSection {...p} />)
    expect((screen.getByLabelText('About how many people will see this per day? (required)') as HTMLInputElement).required).toBe(true)
  }
})
test('reach with a primary goal and no estimate shows the past-data hint', () => {
  render(<LengthSection {...props({ metrics: { primary: 'signup-goal' }, analysis: { reachPerDay: 100, plannedDurationDays: 28 } })} />)
  expect(screen.getByText("There isn't enough past data for this goal to suggest a length yet. 4 weeks is a safe default.")).toBeTruthy()
  expect(screen.queryByText('Choose a goal to get a suggestion.')).toBeNull()
})
test.each(['', '0', '-1'])('required numeric edits %j stay visible without saving', value => {
  const p = props()
  render(<><LengthSection {...p} /><AdvancedSection {...p} /></>)
  blurChange('Planned length (days)', value)
  blurChange('Minimum people per version', value)
  expect((screen.getByLabelText('Planned length (days)') as HTMLInputElement).value).toBe(value)
  expect((screen.getByLabelText('Minimum people per version') as HTMLInputElement).value).toBe(value)
  expect(p.test.stage).not.toHaveBeenCalled()
  expect(p.test.commit).not.toHaveBeenCalled()
})
test.each(['150', '-1', '33.5', ''])('invalid share %j stays visible without saving and explains invalid numbers', value => {
  const p = props()
  render(<VersionsSection {...p} parts={pageBlockParts} />)
  blurChange('Original: Share (%)', value)
  expect((screen.getByLabelText('Original: Share (%)') as HTMLInputElement).value).toBe(value)
  expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Original 50%')
  expect(p.test.stage).not.toHaveBeenCalled()
  expect(p.test.commit).not.toHaveBeenCalled()
  expect(screen.getByText('Use a whole number from 0 to 100.')).toBeTruthy()
})
test('admins see the method control on editable tests and non-admins do not', () => {
  const p = props()
  const view = render(<AdvancedSection {...p} />)
  expect(screen.getByRole('combobox', { name: 'Analysis method' })).toBeInstanceOf(HTMLButtonElement)
  p.surface = { ...surface, isAdmin: false }
  view.rerender(<AdvancedSection {...p} />)
  expect(screen.queryByLabelText('Analysis method')).toBeNull()
  expect(screen.queryByText('Analysis method')).toBeNull()
})
test('drafts have no Results link and unplaced blocks explain how to add them', () => {
  const p = props()
  render(<><TestName {...p} /><pageBlockParts.Binding {...p} /></>)
  expect(screen.queryByRole('link', { name: 'Results' })).toBeNull()
  expect(screen.getByText('This test needs a block on a page. Add it to a Test block.')).toBeTruthy()
})
test.each([
  ['block', ['When rendered', 'When visible']], ['page', ['On a page visit']],
  ['flag', ['When the host records it']], ['code', ['When the host records it']],
] as const)('Advanced renders exactly the allowed exposure options for %s', (kind, labels) => {
  const p = props({ kind, exposurePolicy: kind === 'block' ? 'render' : kind === 'page' ? 'pageview' : 'manual' })
  render(<AdvancedSection {...p} />)
  fireEvent.click(screen.getByText('Advanced settings · for developers'))
  expect(openSelect(screen.getByRole('combobox', { name: 'Exposure policy' })).getAllByRole('option').map(option => option.textContent)).toEqual(labels)
})
test('a goal missing from a successful load reads as no longer existing', async () => {
  metricsFetch()
  render(<GoalSection {...props({ status: 'running', metrics: { primary: 99, guardrails: [] } })} />)
  await waitFor(() => expect(screen.getByText('A goal that no longer exists')).toBeTruthy())
  expect(screen.queryByText('Goal details unavailable')).toBeNull()
})

test.each(['in', 'nin'] as const)('legacy %s lists load as chips and save arrays; running lists are read-only', op => {
  const p = props({ kind: 'flag', targeting: [{ attribute: 'path', op, value: 'US, CA' }] })
  const view = render(<TargetingSection {...p} />)
  expect(screen.getByRole('button', { name: 'Remove US' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove CA' }))
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'path', op, value: ['US'] }] })
  p.test.doc!.status = 'running'
  view.rerender(<TargetingSection {...p} />)
  expect(screen.queryByRole('textbox', { name: 'Value' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Remove US' })).toBeNull()
  expect(screen.getByText('US, CA')).toBeTruthy()
})

test('switching a legacy list operator and editing another row normalize whole-group writes', () => {
  const p = props({ targeting: [{ attribute: 'country', op: 'in', value: 'US, CA' }, { attribute: 'age', op: 'gte', value: 18 }] })
  render(<TargetingSection {...p} />)
  changeField(screen.getAllByLabelText('Comparison')[0]!, { target: { value: 'nin' } })
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'country', op: 'nin', value: ['US', 'CA'] }, { attribute: 'age', op: 'gte', value: 18 }] })
  changeField(screen.getByRole('spinbutton', { name: 'Value' }), { target: { value: '21' } })
  fireEvent.blur(screen.getByRole('spinbutton', { name: 'Value' }))
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'country', op: 'in', value: ['US', 'CA'] }, { attribute: 'age', op: 'gte', value: 21 }] })
})
test('deleting a list rule cannot transfer its unfinished chip draft to the next rule', () => {
  const p = props({ kind: 'flag', targeting: [{ attribute: 'path', op: 'in', value: ['US'] }, { attribute: 'path', op: 'in', value: ['CA'] }] })
  vi.mocked(p.test.stage).mockImplementation(patch => { p.test.doc = { ...p.test.doc!, ...patch }; return true })
  const view = render(<TargetingSection {...p} />)
  changeField(screen.getAllByRole('textbox', { name: 'Value' })[0]!, { target: { value: 'draft' } })
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove rule' })[0]!)
  view.rerender(<TargetingSection {...p} />)
  const remaining = screen.getByRole('textbox', { name: 'Value' }) as HTMLInputElement
  expect(remaining.value).toBe('')
  fireEvent.keyDown(remaining, { key: 'Enter' })
  expect(p.test.stage).toHaveBeenCalledTimes(1)
  expect(p.test.doc!.targeting).toEqual([{ attribute: 'path', op: 'in', value: ['CA'] }])
})

test('real Shell owns the setup title, name breadcrumb, chips and Results link with Start only at the bottom', async () => {
  metricsFetch()
  const p = props({ id: 'test/1', status: 'running' })
  hook.mockReturnValue(p.test)
  const view = render(<TestPage id={p.test.doc!.id} surface={surface} />)
  const shell = view.container.querySelector<HTMLElement>('.xp-tests-shell-header')!
  expect(within(shell).getByRole('heading', { name: 'Welcome test', level: 1 })).toBeTruthy()
  expect(within(within(shell).getByRole('navigation', { name: 'Breadcrumb' })).getByText('Welcome test').getAttribute('aria-current')).toBe('page')
  expect(within(shell).getByText('Page block')).toBeTruthy()
  expect(within(shell).getByText('Running')).toBeTruthy()
  expect(within(shell).getByRole('link', { name: 'Results' }).getAttribute('href')).toBe('/cms/experiments/test%2F1/results')
  expect(within(shell).queryByRole('button', { name: /^Start/ })).toBeNull()
  expect(screen.getByRole('region', { name: 'Readiness' }).contains(screen.getByRole('button', { name: 'Stop' }))).toBe(true)
  expect(screen.getByRole('heading', { name: 'When it runs' })).toBeTruthy()
  expect(view.container.querySelectorAll('.xp-ui-section')).toHaveLength(6)
  expect(view.container.querySelectorAll('.xp-ui-section-number')).toHaveLength(6)
  expect(view.container.querySelector('.xp-test-page--setup')?.getAttribute('style')).toContain('padding-bottom: 0px')
  await waitFor(() => expect(screen.getByText('Main goal')).toBeTruthy())
})

test('name validation errors appear with the first field inside What you are testing', async () => {
  metricsFetch()
  const p = props()
  p.test.errors = { name: 'Give this test a name.' }
  hook.mockReturnValue(p.test)
  const view = render(<TestPage id={1} surface={surface} />)
  const what = view.container.querySelector<HTMLElement>('#section-what')!
  expect(within(what).getByRole('alert').textContent).toBe('Give this test a name.')
  expect(within(what).getByLabelText('Test name')).toBe(what.querySelector('input'))
  expect(screen.getAllByLabelText('Test name')).toHaveLength(1)
  await waitFor(() => expect(screen.getAllByText('Registered').length).toBeGreaterThan(0))
})


test('versions use one visible header, accessible inputs, exact split widths and a muted holdout', () => {
  const p = props({ arms: [
    { key: 'control', kind: 'control', label: 'Original', weight: 40, slot: 'control' },
    { key: 'variantA', kind: 'variant', label: 'Short ask', weight: 20, slot: 'variantA' },
    { key: 'variantB', kind: 'variant', label: 'Long ask', weight: 15, slot: 'variantB' },
    { key: 'variantC', kind: 'variant', label: 'New ask', weight: 15, slot: 'variantC' },
    { key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 10 },
  ] })
  const view = render(<VersionsSection {...p} parts={pageBlockParts} />)
  expect(view.container.querySelectorAll('.xp-version-grid-head')).toHaveLength(1)
  expect(view.container.querySelectorAll('.xp-version-row')).toHaveLength(5)
  const original = view.container.querySelector('.xp-version-row')!
  expect(original.children).toHaveLength(4)
  expect(original.children[3]!.classList.contains('xp-version-remove')).toBe(true)
  expect(original.children[3]!.childElementCount).toBe(0)
  expect(screen.getByRole('textbox', { name: 'Original: Version label' })).toBeTruthy()
  const segments = Array.from(screen.getByRole('img').children) as HTMLElement[]
  expect(segments.map(node => node.style.width)).toEqual(['40%', '20%', '15%', '15%', '10%'])
  expect(segments.map(node => node.style.background)).toEqual(['var(--xp-series-muted)', 'var(--xp-series-a)', 'var(--xp-series-b)', 'var(--xp-series-c)', 'var(--xp-series-muted)'])
  expect(screen.getByText('Short ask 20%')).toBeTruthy()
  changeField(screen.getByLabelText('Original: Share (%)'), { target: { value: '20' } })
  expect(segments[0]!.style.width).toBe('20%')
  expect(screen.getAllByRole('button', { name: 'Remove version' })).toHaveLength(4)
  expect(screen.getAllByRole('button').every(button => button.closest('.xp-ui-button-group'))).toBe(true)
})

test('block binding groups repeated placements per page using the maximum count in one document version', () => {
  const p = props()
  const placement = { collection: 'pages', id: 1, title: 'Landing', editorUrl: '/edit/1', detail: 'Published', ok: true }
  p.test.preflight!.placements = [placement, placement, { ...placement, detail: 'Draft' },
    { ...placement, id: 2, title: 'Thank you', editorUrl: '/edit/2', detail: 'Draft' }]
  const view = render(<pageBlockParts.Binding {...p} />)
  expect(screen.getByText('Page: Landing (placed 2 times)')).toBeTruthy()
  expect(screen.getByText('Page: Thank you')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open page: Landing (Published)' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open page: Thank you (Draft)' })).toBeTruthy()
  expect(view.container.querySelectorAll('.xp-page-binding-row')).toHaveLength(2)
  expect(view.container.querySelector('.xp-page-binding > p')?.textContent).toBe('Versions are edited on the page.')
})

test('Advanced opens when a threshold error arrives and leaves the field error visible', () => {
  const p = props()
  const view = render(<AdvancedSection {...p} />)
  const details = view.container.querySelector('details')!
  expect(details.open).toBe(false)
  p.test.errors = { 'analysis.minExposuresPerArm': 'Enter a minimum of one person per version.' }
  view.rerender(<AdvancedSection {...p} />)
  expect(details.open).toBe(true)
  expect(within(details).getByRole('alert').textContent).toBe('Enter a minimum of one person per version.')
})

test('Advanced mounts open when an analysis error is already present', () => {
  const p = props()
  p.test.errors = { 'analysis.minExposuresPerArm': 'Enter a minimum of one person per version.' }
  const view = render(<AdvancedSection {...p} />)
  expect(view.container.querySelector('details')!.open).toBe(true)
})

test('Advanced stays closed after a synced close while the same error remains', () => {
  const p = props()
  p.test.errors = { 'analysis.minExposuresPerArm': 'Enter a minimum of one person per version.' }
  const view = render(<AdvancedSection {...p} />)
  const details = view.container.querySelector('details')!
  expect(details.open).toBe(true)
  details.open = false
  fireEvent(details, new Event('toggle'))
  expect(details.open).toBe(false)
  view.rerender(<AdvancedSection {...p} />)
  expect(details.open).toBe(false)
})

test('jumpToSection reopens Advanced after a synced close and it stays open on rerender', () => {
  const p = props()
  p.test.errors = { 'analysis.minExposuresPerArm': 'Enter a minimum of one person per version.' }
  const view = render(<AdvancedSection {...p} />)
  const details = view.container.querySelector('details')!
  expect(details.open).toBe(true)
  details.open = false
  fireEvent(details, new Event('toggle'))
  expect(details.open).toBe(false)
  jumpToSection('advanced')
  fireEvent(details, new Event('toggle'))
  expect(details.open).toBe(true)
  view.rerender(<AdvancedSection {...p} />)
  expect(details.open).toBe(true)
})

test('Advanced reopens for a returning error after its closed state was synced', () => {
  const p = props()
  p.test.errors = { 'analysis.minExposuresPerArm': 'Enter a minimum of one person per version.' }
  const view = render(<AdvancedSection {...p} />)
  const details = view.container.querySelector('details')!
  expect(details.open).toBe(true)
  details.open = false
  fireEvent(details, new Event('toggle'))
  expect(details.open).toBe(false)
  p.test.errors = {}
  view.rerender(<AdvancedSection {...p} />)
  expect(details.open).toBe(false)
  p.test.errors = { 'analysis.minExposuresPerArm': 'Enter a minimum of one person per version.' }
  view.rerender(<AdvancedSection {...p} />)
  expect(details.open).toBe(true)
})

test('a deleted primary goal displays Choose a goal with a matching old baseline present', async () => {
  metricsFetch()
  const p = props({ metrics: { primary: 99 } })
  p.test.preflight!.baseline = { metricId: 99, value: .03, days: 28 }
  render(<GoalSection {...p} />)
  await waitFor(() => expect(screen.getAllByText('Registered').length).toBeGreaterThan(0))
  expect(screen.getByRole('combobox', { name: 'Main goal' }).textContent).toBe('Choose a goal')
  expect(p.test.stage).not.toHaveBeenCalled()
})

test('whole-page versions show Page ready or Add a page address for their current target', () => {
  const p = props({ kind: 'page', arms: defaultArms('page').map((arm, i) => ({ ...arm, pageTarget: i ? '' : '/welcome' })) })
  render(<VersionsSection {...p} parts={pageParts} />)
  expect(screen.getByText('Page ready')).toBeTruthy()
  expect(screen.getByText('Add a page address')).toBeTruthy()
})


test('holdout explanation appears only when there is a holdout arm', () => {
  const p = props()
  const view = render(<VersionsSection {...p} parts={pageBlockParts} />)
  expect(screen.queryByText(/The holdout sees Original and is measured/)).toBeNull()
  p.test.doc!.arms = [...p.test.doc!.arms, { key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 0 }]
  view.rerender(<VersionsSection {...p} parts={pageBlockParts} />)
  expect(screen.getByText(/The holdout sees Original and is measured/)).toBeTruthy()
})

test.each([2, 8])('there is no goal search with %s goals', async count => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ docs: Array.from({ length: count }, (_, i) => ({ id: i + 1, name: `Goal ${i + 1}`, source: 'signup' })) }) })))
  render(<GoalSection {...props()} />)
  await screen.findByRole('combobox', { name: 'Goal 1' })
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(screen.queryByRole('textbox', { name: 'Search goals' })).toBeNull()
})

test('page block tests never offer the Path attribute; setting tests still do', () => {
  const block = props({ targeting: [{ attribute: 'age', op: 'gte', value: 18 }] })
  const view = render(<TargetingSection {...block} />)
  expect(openSelect(screen.getByRole('combobox', { name: 'Attribute' })).queryByRole('option', { name: 'Path' })).toBeNull()
  view.unmount()
  const flag = props({ kind: 'flag', targeting: [{ attribute: 'age', op: 'gte', value: 18 }] })
  render(<TargetingSection {...flag} />)
  expect(openSelect(screen.getByRole('combobox', { name: 'Attribute' })).getByRole('option', { name: 'Path' })).toBeTruthy()
})
test('an existing path rule on a page block test is read-only with a removal note', () => {
  const p = props({ targeting: [{ attribute: 'path', op: 'in', value: ['/a'] }, { attribute: 'age', op: 'gte', value: 18 }] })
  render(<TargetingSection {...p} />)
  expect(screen.getByText('This rule no longer applies to page block tests; remove it.')).toBeTruthy()
  expect(screen.getAllByRole('combobox', { name: 'Attribute' })).toHaveLength(1)
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove rule' })[0]!)
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [{ attribute: 'age', op: 'gte', value: 18 }] })
})

test('whole-page holdouts stay under Advanced and have no picker row', () => {
  const p = props({ kind: 'page', arms: [...defaultArms('page'), { key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 10 }] })
  const view = render(<VersionsSection {...p} parts={pageParts} />)
  expect(screen.queryByRole('button', { name: 'Add a holdout' })).toBeNull()
  expect(screen.queryByLabelText('Holdout: Version label')).toBeNull()
  view.unmount()
  render(<AdvancedSection {...p} />)
  expect(screen.getByLabelText('Holdout: Version label')).toBeTruthy()
  expect(screen.getByLabelText('Holdout: Share (%)')).toBeTruthy()
})

const clickMetric = { id: 3, name: 'Hero interest', source: 'click:hero-cta' }
function clickGoalsFetch(status = 200) {
  const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/click-keys')
    ? { keys: [{ key: 'hero-cta', arms: ['control', 'variantA'], label: 'Hero' }] }
    : { docs: [{ id: 1, name: 'Registration', source: 'signup' }, clickMetric, { id: 4, name: 'Other clicks', source: 'click:footer' }] }),
  { status: url.endsWith('/click-keys') ? status : 200 }))
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
function clickProps(primary?: number) {
  const p = props({ metrics: { primary } })
  p.surface = { ...surface, metricSources: [...surface.metricSources,
    { id: 'click:', label: 'A click on the page', kind: 'binomial', keyedBy: 'visitor', clientWritable: true }] }
  return p
}
test('click goals found on the page lead every role picker under the page group, labeled by goal name alone', async () => {
  clickGoalsFetch()
  render(<GoalSection {...clickProps()} />)
  await screen.findByRole('combobox', { name: 'Hero interest' })
  const select = screen.getByRole('combobox', { name: 'Main goal' })
  const menu = openSelect(select)
  expect(menu.getByRole('group', { name: "On this test's page" }).textContent).toContain('Hero interest')
  expect(menu.getAllByRole('option').map(option => option.textContent)).toEqual(['Choose a goal', 'Hero interest', 'Registration', 'Other clicks'])
  expect(screen.queryByText(/Goals inside linked documents/)).toBeNull()
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByText('Clicks can include bots. For big decisions, use a goal your server records.')).toBeNull()
  expect(screen.queryByText('+ New click goal')).toBeNull()
})
test.each([403, 500])('a failed click-key read (%s) silently keeps the flat goal list', async status => {
  clickGoalsFetch(status)
  render(<GoalSection {...clickProps(3)} />)
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Main goal' }).textContent).toBe('Hero interest'))
  openSelect(screen.getByRole('combobox', { name: 'Main goal' }))
  expect(screen.queryByRole('group', { name: "On this test's page" })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('Clicks can include bots. For big decisions, use a goal your server records.')).toBeTruthy()
})
test('click-key reads refetch once on a visible tab return and are manager only', async () => {
  const fetcher = clickGoalsFetch()
  const p = clickProps(3)
  const view = render(<GoalSection {...p} />)
  await screen.findByText('Clicks can include bots. For big decisions, use a goal your server records.')
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/click-keys'))).toHaveLength(1)
  fireEvent(document, new Event('visibilitychange')); fireEvent.focus(window)
  await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/click-keys'))).toHaveLength(2))
  view.unmount()
  fetcher.mockClear()
  render(<GoalSection {...p} surface={{ ...p.surface, canManage: false }} />)
  await screen.findByText('Clicks can include bots. For big decisions, use a goal your server records.')
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/click-keys'))).toBe(false)
})
test('no click goals means no linked-document note and no click-primary help', async () => {
  metricsFetch()
  render(<GoalSection {...props({ metrics: { primary: 1 } })} />)
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Main goal' }).textContent).toBe('Registered'))
  expect(screen.queryByText(/Goals inside linked documents/)).toBeNull()
  expect(screen.queryByText('Clicks can include bots. For big decisions, use a goal your server records.')).toBeNull()
})
test.each([
  { primary: 3, clientWritable: false, warns: true },
  { primary: 1, clientWritable: true, warns: true },
  { primary: 1, clientWritable: false, warns: false },
])('the goal section explains browser reporting only when the primary goal allows it ($primary, $clientWritable)', async ({ primary, clientWritable, warns }) => {
  clickGoalsFetch()
  const p = clickProps(primary)
  p.surface.metricSources = p.surface.metricSources.map(source => source.id === 'signup' ? { ...source, clientWritable } : source)
  render(<GoalSection {...p} />)
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Main goal' }).textContent).toContain(primary === 3 ? 'Hero interest' : 'Registration'))
  expect(Boolean(screen.queryByText(primary === 3 ? METRICS_COPY.clickPrimary : METRICS_COPY.browserWritablePrimary))).toBe(warns)
  if (primary === 3) expect(screen.queryByText(METRICS_COPY.browserWritablePrimary)).toBeNull() // one warning, the short one
})
test('grouped and plain SelectEdit and the targeting CheckboxList retain values and commit behaviour', () => {
  const commit = vi.fn(), toggle = vi.fn()
  const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]
  const groups = [{ label: 'First group', options: options.slice(0, 1) }, { options: options.slice(1) }]
  const view = render(<><SelectEdit label="Select" value="a" options={options} groups={groups} onCommit={commit} />
    <CheckboxList label="Checks" value={['a']} options={options} onToggle={toggle} /></>)
  openSelect(screen.getByRole('combobox'))
  expect(screen.getByRole('group', { name: 'First group' })).toBeTruthy()
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.queryByRole('list')).toBeNull()
  changeField(screen.getByRole('combobox'), { target: { value: 'b' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Beta' }))
  expect(commit).toHaveBeenCalledWith('b'); expect(toggle).toHaveBeenCalledWith('b', true)
  view.rerender(<><SelectEdit label="Select" value="a" options={options} onCommit={commit} />
    <CheckboxList label="Checks" value={['a']} options={options} onToggle={toggle} /></>)
  expect(screen.queryByRole('heading')).toBeNull(); expect(screen.queryByRole('list')).toBeNull()
  expect((screen.getByRole('checkbox', { name: 'Alpha' }) as HTMLInputElement).checked).toBe(true)
})

test('an older click-key response arriving last cannot replace the latest page grouping', async () => {
  const pending: Array<(response: Response) => void> = []
  vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/click-keys')
    ? new Promise<Response>(resolve => { pending.push(resolve) })
    : Promise.resolve(new Response(JSON.stringify({ docs: [clickMetric] })))))
  render(<GoalSection {...clickProps()} />)
  await screen.findByRole('combobox', { name: 'Hero interest' })
  expect(pending).toHaveLength(1)
  fireEvent.focus(window)
  expect(pending).toHaveLength(2)
  await act(async () => { pending[1]!(new Response(JSON.stringify({ keys: [{ key: 'hero-cta', arms: ['control'], label: 'Latest Hero' }] }))) })
  const group = () => openSelect(screen.getByRole('combobox', { name: 'Main goal' })).queryByRole('group', { name: "On this test's page" })?.querySelector('[role="option"]')
  expect(group()?.textContent).toBe('Hero interest')
  // The older read found no click goal on the page; it must not empty the latest grouping.
  await act(async () => { pending[0]!(new Response(JSON.stringify({ keys: [] }))) })
  expect(group()?.textContent).toBe('Hero interest')
})

test.each([false, true])('versions mount keeps share edits; canvas summary cannot rename, add or remove versions (%s)', contentOnCanvas => {
  const p = props()
  render(<VersionsSection {...p} parts={pageBlockParts} contentOnCanvas={contentOnCanvas} />)
  expect(Boolean(screen.queryByLabelText('Variant A: Version label'))).toBe(!contentOnCanvas)
  expect(Boolean(screen.queryByRole('button', { name: 'Add a version' }))).toBe(!contentOnCanvas)
  expect(Boolean(screen.queryByRole('button', { name: 'Remove version' }))).toBe(!contentOnCanvas)
  if (contentOnCanvas) expect(screen.getByText('Edit version content on the canvas.')).toBeTruthy()
  const share = screen.getByLabelText('Original: Share (%)')
  changeField(share, { target: { value: '40' } }); fireEvent.blur(share)
  expect(p.test.stage).toHaveBeenCalledWith({ arms: [{ ...p.test.doc!.arms[0], weight: 40 }, { ...p.test.doc!.arms[1], weight: 60 }] })
})


test.each(['localizedPlacements', 'differingPlacements'] as const)('binding preserves %s server rows, counts, titles, editor links and languages', async fixture => {
  const fixtures = await import('../../_helpers/localizedPlacements.js')
  const localizedPlacements = fixtures[fixture]
  const p = props()
  p.test.preflight!.placements = localizedPlacements
  const view = render(<><pageBlockParts.Binding {...p} /><pageBlockParts.VersionContent {...p} armIndex={0} /></>)
  expect(Array.from(view.container.querySelectorAll('.xp-page-binding-row')).map(row => Array.from(row.children).map(child => child.textContent).join(' '))).toEqual([
    'Page: Home · Languages: English Published Open page',
    fixture === 'differingPlacements' ? 'Page: Accueil · Languages: French (placed 3 times) Published Open page' : 'Page: Home · Languages: French Published Open page',
    fixture === 'differingPlacements' ? 'Page: Home draft · All languages Draft Open page' : 'Page: Home · All languages Draft Open page',
  ])
  expect(screen.getAllByRole('link', { name: /^Open page:/ }).map(link => link.getAttribute('href'))).toEqual(['/edit/en', '/edit/fr', '/edit/draft'])
  expect(screen.getAllByRole('link', { name: /Edit on page/ }).map(link => link.getAttribute('href'))).toEqual(['/edit/en', '/edit/fr', '/edit/draft'])
  expect(screen.getAllByRole('link', { name: /Edit on page/ }).map(link => [link.textContent, link.getAttribute('aria-label')])).toEqual([
    ['Edit on page: Home (Published) · Languages: English', 'Edit on page: Home (Published) · Languages: English'],
    [`Edit on page: ${fixture === 'differingPlacements' ? 'Accueil' : 'Home'} (Published) · Languages: French`, `Edit on page: ${fixture === 'differingPlacements' ? 'Accueil' : 'Home'} (Published) · Languages: French`],
    [`Edit on page: ${fixture === 'differingPlacements' ? 'Home draft' : 'Home'} (Draft) · All languages`, `Edit on page: ${fixture === 'differingPlacements' ? 'Home draft' : 'Home'} (Draft) · All languages`],
  ])
})

test('localized version content distinguishes published and draft rows and deduplicates editor URLs', () => {
  const p = props()
  p.test.preflight!.placements = [
    { collection: 'pages', id: 10, title: 'Home', detail: 'Published', allLocales: true, ok: true, editorUrl: '/edit/published' },
    { collection: 'pages', id: 10, title: 'Home', detail: 'Draft', allLocales: true, ok: false, editorUrl: '/edit/draft' },
    { collection: 'pages', id: 10, title: 'Accueil', detail: 'Draft', locales: ['French'], ok: false, editorUrl: '/edit/draft' },
    { collection: 'plain', id: 20, title: 'Plain', detail: 'Draft', ok: false, editorUrl: '/edit/draft' },
  ]
  render(<pageBlockParts.VersionContent {...p} armIndex={0} />)
  expect(screen.getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Edit on page: Home (Published) · All languages', '/edit/published'],
    ['Edit on page: Home (Draft) · All languages', '/edit/draft'],
  ])
})


test.each([false, true])('same editor URL combines language and publication coverage (all languages: %s)', all => {
  const p = props()
  p.surface = { ...p.surface, contentLanguageLabels: all ? ['English', 'French'] : ['English', 'French', 'German'] }
  p.test.preflight!.placements = [
    { collection: 'pages', id: 10, title: 'Home', detail: 'Published', locales: ['English'], ok: true, editorUrl: '/edit/shared' },
    { collection: 'pages', id: 10, title: 'Home', detail: 'Draft', locales: ['French'], ok: false, editorUrl: '/edit/shared' },
  ]
  render(<><pageBlockParts.Binding {...p} /><pageBlockParts.VersionContent {...p} armIndex={0} /></>)
  const label = `Home (Published, Draft) · ${all ? 'All languages' : 'Languages: English, French'}`
  expect(screen.getByRole('link', { name: `Edit on page: ${label}` }).textContent).toBe(`Edit on page: ${label}`)
  expect(screen.getAllByRole('link', { name: /^Edit on page:/ })).toHaveLength(1)
  expect(screen.getByRole('link', { name: 'Open page: Home (Published) · Languages: English' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open page: Home (Draft) · Languages: French' })).toBeTruthy()
})

test('same editor URL combines two published language rows', () => {
  const p = props()
  p.test.preflight!.placements = ['English', 'French'].map(language => ({ collection: 'pages', id: 10, title: 'Home', detail: 'Published', locales: [language], ok: true, editorUrl: '/edit/shared' }))
  render(<pageBlockParts.VersionContent {...p} armIndex={0} />)
  expect(screen.getByRole('link', { name: 'Edit on page: Home (Published) · Languages: English, French' })).toBeTruthy()
})

test('saving an attribute rule leaves an earlier-test audience in its original position', () => {
  const cohort = { id: 'stored-row', kind: 'cohort', sourceExperiment: 7, sourcePhase: null, arms: ['variantA'], include: true }
  const p = props({ targeting: [cohort as unknown as import('../../../../src/cohorts/rule.js').CohortRule,
    { attribute: 'age', op: 'gte', value: 18 }] })
  render(<TargetingSection {...p} />)
  blurChange('Value', '21')
  const round = screen.getByRole('combobox', { name: COHORT_EDITOR.round })
  expect(round).toMatchObject({ disabled: true, value: 'latest' })
  expect(within(round).getByText(COHORT_EDITOR.chooseTestFirst)).toBeTruthy()
  expect(p.test.stage).toHaveBeenLastCalledWith({ targeting: [cohort, { attribute: 'age', op: 'gte', value: 21 }] })
})
