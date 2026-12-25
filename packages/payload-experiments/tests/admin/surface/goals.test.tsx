// @vitest-environment jsdom
import '../../_helpers/popover.js'
import { changeField, openSelect } from '../../_helpers/select.js'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, URL as NodeURL } from 'node:url'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
vi.mock('@payloadcms/ui', async () => (await import('../_helpers/payloadUiMock.js')).payloadUiMock())
import type { SurfaceProps } from '../../../src/testSurface/surface/contracts.js'
import { GoalForm } from '../../../src/admin/surface/goals/GoalForm.js'
import { GoalsList } from '../../../src/admin/surface/goals/GoalsList.js'
import { TestsSurface } from '../../../src/admin/surface/TestsSurface.js'
import { TestsSurface as AdminTestsSurface } from '../../../src/admin/views/TestsSurfaceClient.js'
import { setStepNav } from '../_helpers/payloadUiMock.js'
import type { Goal, GoalUsageTest } from '../../../src/admin/surface/goals/goals.model.js'
import { serializeMetricSources } from '../../../src/collections/serialize.js'
import { resolveOptions } from '../../../src/options.js'
import { sampleOptions } from '../../collections/fixtures.js'

const push = vi.hoisted(() => vi.fn())
vi.mock('next/navigation.js', () => ({ useRouter: () => ({ push }) }))
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const surface: SurfaceProps = { adminRoute: '/control', apiRoute: '/data/', canManage: true, canReadResults: true, isAdmin: false,
  flagPoints: [], attributeKeys: {}, metricSources: [
    { id: 'signup', label: 'Registrations', kind: 'binomial', keyedBy: 'visitor', clientWritable: true },
    { id: 'gift', label: 'Gift amounts', kind: 'revenue', keyedBy: 'user', clientWritable: false },
  ] }
const goal: Goal = { id: 7, name: 'Register', slug: 'register', source: 'signup', direction: 'increase', attributionWindowHours: 168, minSampleSize: 150, guardrailThreshold: 0.05 }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
function shellHeader() {
  const header = screen.getByRole('heading', { level: 1 }).closest<HTMLElement>('header.xp-tests-shell-header')
  expect(header).not.toBeNull()
  return header!
}
function fill(name = 'Completed registrations') {
  changeField(screen.getByLabelText('Name'), { target: { value: name } })
  changeField(screen.getByRole('combobox', { name: 'Measured by' }), { target: { value: 'signup' } })
}
async function loadForm(tests: GoalUsageTest[] = [], loaded = goal, props = surface) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => response(init?.method === 'PATCH'
    ? { doc: { ...loaded, ...JSON.parse(String(init.body)) } } : url.includes('/xp-experiments?') ? { docs: tests } : loaded))
  vi.stubGlobal('fetch', fetch)
  render(<GoalForm surface={props} id="7" />)
  await screen.findByLabelText('Name')
  return fetch
}
function submitEdit() {
  fireEvent.submit(screen.getByLabelText('Name').closest('form')!)
}
function changeName(value: string) {
  changeField(screen.getByLabelText('Name'), { target: { value } })
}
test('list pages through goals and tests and renders compact rows, kinds, directions and distinct usage', async () => {
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    const next = url.endsWith('page=2')
    if (url.includes('xp-metrics')) return response({ docs: next ? [{ ...goal, id: 'other', name: 'Give', source: 'gift', direction: 'decrease' }] : [goal], hasNextPage: !next })
    return response({ docs: next ? [{ id: 'two', metrics: { secondary: [7] } }] : [{ id: 'one', metrics: { primary: 7, guardrails: [7] } }], hasNextPage: !next })
  })
  vi.stubGlobal('fetch', fetch)
  render(<GoalsList surface={surface} returnToTest="test/1" />)
  const row = (await screen.findByRole('link', { name: 'Register' })).closest('article')!
  const link = within(row).getByRole('link', { name: 'Register' })
  expect(link.matches('a.xp-tests-row-link')).toBe(true)
  expect(row.querySelector(':scope > .xp-tests-row-menu .xp-tests-row-menu-trigger')).toBeTruthy()
  expect(fireEvent.click(link)).toBe(true)
  // "Once per person" is the usual way a goal counts and goes unsaid; "every time" and "amount" show.
  expect(within(row).queryByText('Once per person')).toBeNull()
  expect(row.querySelector('.xp-tests-kind')).toBeNull()
  // "More is better" is the usual case and goes unsaid; only "Less is better" shows.
  expect(within(row).queryByText('More is better')).toBeNull()
  expect(row.querySelector('.xp-tests-row-line')!.textContent).toBe('Used by 2 tests')
  expect(within(row).getByText('Used by 2 tests')).toBeTruthy()
  const unused = screen.getByRole('link', { name: 'Give' }).closest('article')!
  expect(within(unused).getByText('Less is better')).toBeTruthy()
  // While choosing for a test, every row has the same menu.
  expect(unused.querySelector(':scope > .xp-tests-row-menu .xp-tests-row-menu-trigger')).toBeTruthy()
  expect(within(unused).getByText('Amount')).toBeTruthy()
  expect(within(unused).getByText('Not used yet')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'New goal' }).getAttribute('href')).toBe('/control/experiments/goals/new?return=test%2F1')
  expect(screen.getByRole('link', { name: 'Register' }).getAttribute('href')).toBe('/control/experiments/goals/7?return=test%2F1')
  expect(screen.getByRole('link', { name: 'Back to the test' }).getAttribute('href')).toBe('/control/experiments/test%2F1')
  fireEvent.click(within(row).getByRole('button', { name: 'Actions for Register' }))
  fireEvent.click(within(row).getByRole('menuitem', { name: 'Use this goal' }))
  expect(push).toHaveBeenCalledWith('/control/experiments/test%2F1?goal=7')
  expect(shellHeader().contains(screen.getByRole('link', { name: 'New goal' }))).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(4)
  for (const call of fetch.mock.calls) expect(call[1]).toMatchObject({ credentials: 'include' })
})
test('empty goals explain their purpose and keep New goal available', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => response({ docs: [] })))
  render(<GoalsList surface={surface} />)
  expect(await screen.findByText('No goals yet. A goal is what a test tries to improve.')).toBeTruthy()
  expect(screen.getAllByRole('link', { name: 'New goal' })).toHaveLength(2)
})
test('Use this goal encodes the test path and goal query under the configured admin route', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => response({ docs: url.includes('xp-metrics') ? [{ ...goal, id: 'goal/with & symbols' }] : [] })))
  render(<GoalsList surface={{ ...surface, adminRoute: '/' }} returnToTest="test/1" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for Register' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Use this goal' }))
  expect(push).toHaveBeenCalledWith('/experiments/test%2F1?goal=goal%2Fwith+%26+symbols')
})
test('the single goal form has a plain card without section progress', async () => {
  await loadForm()
  const card = screen.getByRole('heading', { level: 2, name: 'Goal details' }).closest('.xp-ui-card')!
  expect(card).not.toBeNull()
  expect(card.classList.contains('xp-ui-section')).toBe(false)
  expect(card.querySelector('.xp-ui-section-number, .xp-ui-section-complete')).toBeNull()
  expect(screen.queryByLabelText('Incomplete')).toBeNull()
})
test('new goal derives an editable short name and posts only collection fields, converting percent to fraction', async () => {
  const fetch = vi.fn(async () => response({ doc: { ...goal, id: 'goal-uuid' } }))
  vi.stubGlobal('fetch', fetch)
  const { container } = render(<GoalForm surface={surface} returnToTest="test/1" />)
  // Nothing to load: the form is there on the first render, with no skeleton frame.
  expect(container.querySelector('[data-skeleton]')).toBeNull()
  expect(screen.getByLabelText('Name')).toBeTruthy()
  fill()
  expect(screen.getByLabelText('Short name').closest('details')!.open).toBe(false)
  expect(screen.queryByText("Can't be changed after the goal is saved.")).toBeNull()
  const direction = screen.getByRole('combobox', { name: 'Which is better?' })
  openSelect(direction)
  expect(screen.getByRole('option', { name: 'More' })).toBeTruthy()
  fireEvent.click(screen.getByRole('option', { name: 'Less' }))
  expect((screen.getByLabelText('Short name') as HTMLInputElement).value).toBe('completed-registrations')
  changeField(screen.getByLabelText('Short name'), { target: { value: 'my-goal' } })
  changeField(screen.getByLabelText('Name'), { target: { value: 'New title' } })
  expect((screen.getByLabelText('Short name') as HTMLInputElement).value).toBe('my-goal')
  changeField(screen.getByLabelText('Warn when it gets worse by (%)'), { target: { value: '8' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create goal' }))
  await waitFor(() => expect(push).toHaveBeenCalledWith('/control/experiments/test%2F1?goal=goal-uuid'))
  expect(fetch).toHaveBeenCalledWith('/data/xp-metrics', expect.objectContaining({ method: 'POST', credentials: 'include' }))
  const request = fetch.mock.calls[0] as unknown as [string, RequestInit]
  expect(JSON.parse(request[1].body as string)).toEqual({ name: 'New title', slug: 'my-goal', source: 'signup', direction: 'decrease',
    attributionWindowHours: 168, minSampleSize: 150, capping: { type: null, value: null }, guardrailThreshold: 0.08 })
})
test('revenue defaults and shared capping validation match the collection', async () => {
  const fetch = vi.fn(async () => response({ doc: goal }))
  vi.stubGlobal('fetch', fetch)
  render(<GoalForm surface={surface} />)
  await screen.findByLabelText('Name')
  fill('Gifts')
  changeField(screen.getByRole('combobox', { name: 'Measured by' }), { target: { value: 'gift' } })
  fireEvent.click(screen.getByText('Advanced', { selector: 'summary' }))
  const cap = screen.getByRole('combobox', { name: 'Limit by' }) as HTMLButtonElement
  expect(cap.value).toBe('0.99')
  expect(screen.queryByLabelText('Fixed amount')).toBeNull()
  openSelect(cap)
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([
    'Limit the largest 1%', 'Limit the largest 5%', 'Limit to a fixed amount',
  ])
  fireEvent.click(screen.getByRole('option', { name: 'Limit to a fixed amount' }))
  submitEdit()
  expect(screen.getByRole('alert').textContent).toBe('Enter an amount of zero or more.')
  expect(screen.getByLabelText('Fixed amount').getAttribute('aria-invalid')).toBe('true')
  expect(fetch).not.toHaveBeenCalled()
  changeField(screen.getByLabelText('Fixed amount'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create goal' }))
  await waitFor(() => expect(push).toHaveBeenCalledWith('/control/collections/xp-metrics'))
  const request = fetch.mock.calls[0] as unknown as [string, RequestInit]
  expect(JSON.parse(request[1].body as string).capping).toEqual({ type: 'absolute', value: 2 })
})
test('existing revenue goals without a cap show the same default the server applies on save', async () => {
  await loadForm([], { ...goal, source: 'gift' })
  fireEvent.click(screen.getByText('Advanced', { selector: 'summary' }))
  expect((screen.getByRole('combobox', { name: 'Limit by' }) as HTMLButtonElement).value).toBe('0.99')
  expect(screen.queryByLabelText('Fixed amount')).toBeNull()
})
test('an untouched fixed amount can lose focus without an autosave error', async () => {
  const fetch = await loadForm([], { ...goal, source: 'gift' })
  fireEvent.click(screen.getByText('Advanced', { selector: 'summary' }))
  changeField(screen.getByRole('combobox', { name: 'Limit by' }), { target: { value: 'absolute' } })
  const amount = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Fixed amount' })
  fireEvent.focus(amount)
  fireEvent.blur(amount)
  expect(amount.value).toBe('')
  expect(amount.getAttribute('aria-invalid')).not.toBe('true')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByText(/couldn.t save/i)).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(2)
  changeField(amount, { target: { value: '25.50' } })
  fireEvent.blur(amount)
  await screen.findByText('Saved')
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(fetch).toHaveBeenLastCalledWith('/data/xp-metrics/7', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ capping: { type: 'absolute', value: 25.5 } }),
  }))
})
test.each([[0.07, '7'], [0.29, '29']] as const)('threshold %s displays as %s without float noise', async (guardrailThreshold, display) => {
  await loadForm([], { ...goal, guardrailThreshold })
  expect((screen.getByLabelText('Warn when it gets worse by (%)') as HTMLInputElement).value).toBe(display)
})
test('threshold can be cleared and saves the default', async () => {
  const fetch = await loadForm([], { ...goal, guardrailThreshold: 0.29 })
  const input = screen.getByLabelText('Warn when it gets worse by (%)') as HTMLInputElement
  changeField(input, { target: { value: '' } })
  expect(input.value).toBe('')
  fetch.mockResolvedValueOnce(response({ doc: goal }))
  submitEdit()
  await screen.findByText('Saved')
  expect(fetch).toHaveBeenLastCalledWith('/data/xp-metrics/7', expect.objectContaining({ body: expect.stringContaining('"guardrailThreshold":0.05') }))
})
test('invalid threshold opens Advanced and shows an associated field error without saving', async () => {
  const fetch = await loadForm()
  const input = screen.getByLabelText('Warn when it gets worse by (%)')
  const advanced = input.closest('details')!
  expect(advanced.open).toBe(false)
  changeField(input, { target: { value: '-1' } })
  submitEdit()
  const error = screen.getByText('Enter a percentage of zero or more, or leave blank for 5%.')
  expect(error.textContent).toBe('Enter a percentage of zero or more, or leave blank for 5%.')
  expect(advanced.open).toBe(true)
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(input.getAttribute('aria-describedby')).toBe(error.id)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(push).not.toHaveBeenCalled()
})
test('existing goal loads behind one skeleton with a title bar, then keeps a generic Goal title on failure', async () => {
  let finish!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve })))
  const { container } = render(<TestsSurface {...surface} route="goal" id="7" />)
  // No stand-in "Goal" while the name loads: a title bar, and a bar for the name's crumb.
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  const header = container.querySelector<HTMLElement>('header.xp-tests-shell-header')!
  expect(header.querySelector('.xp-tests-shell-title .xp-ui-skeleton-bar--display')).not.toBeNull()
  const crumbs = within(header).getByRole('navigation')
  expect(crumbs.textContent).toBe('Tests›Goals›')
  expect(crumbs.querySelector('li:last-child > .xp-ui-skeleton-bar')).not.toBeNull()
  expect(within(crumbs).getByRole('link', { name: 'Goals' }).getAttribute('href')).toBe('/control/collections/xp-metrics')
  // The form's shape: the Fields card with a label and a box per field; the status is for screen readers only.
  const status = screen.getByRole('status')
  expect(status.textContent).toBe('Loading goals…')
  expect(status.className).toBe('xp-ui-sr-only')
  const skeleton = container.querySelector('[data-skeleton] > [aria-hidden="true"]')!
  expect(skeleton.querySelector('.xp-goal-card > .xp-ui-skeleton-bar--title')).not.toBeNull()
  expect(skeleton.querySelectorAll('.xp-ui-skeleton-field .xp-ui-skeleton-bar--field')).toHaveLength(4)
  finish(response({ errors: [{ message: 'Unable to load this goal.' }] }, 500))
  await screen.findByRole('alert')
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Goal')
  expect(within(shellHeader()).getByRole('navigation').textContent).toBe('Tests›Goals›Goal')
  expect(container.querySelector('[data-skeleton]')).toBeNull()
  expect(screen.queryByText('New goal')).toBeNull()
})
test('a used goal locks its short name and leaves out Delete with one line saying why', async () => {
  const fetch = await loadForm([{ id: 1, name: 'First', metrics: { secondary: [7], primary: 7 } }, { id: 2, name: 'Second', metrics: { guardrails: [7] } }])
  expect((screen.getByLabelText('Short name') as HTMLInputElement).readOnly).toBe(true)
  expect(screen.getByLabelText('Short name').getAttribute('aria-describedby')).toBeTruthy()
  expect(screen.getByText("Can't be changed after the goal is saved.")).toBeTruthy()
  // The server refuses a source change on a used goal (CORE-29), so the form never offers one.
  expect((screen.getByRole('combobox', { name: 'Measured by' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText('What this goal measures stays the same once a test uses it.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Delete goal' })).toBeNull()
  expect(document.getElementById('xp-goal-used')!.textContent).toBe('To delete this goal, first remove it from the tests that use it.')
  expect(within(shellHeader()).queryByText(/In use by/)).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('navigation').textContent).toBe('Tests›Goals›Register')
})
test('usage on later pages also locks the short name', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => response(!url.includes('/xp-experiments?') ? goal : url.endsWith('page=1')
    ? { docs: [{ id: 2, name: 'Unused', metrics: {} }], hasNextPage: true } : { docs: [{ id: 1, name: 'Later page', metrics: { primary: 7 } }] })))
  render(<GoalForm surface={surface} id="7" />)
  expect((await screen.findByLabelText('Short name') as HTMLInputElement).readOnly).toBe(true)
  expect(document.getElementById('xp-goal-used')!.textContent).toBe('To delete this goal, first remove it from the tests that use it.')
})
test('renaming an unused goal leaves its stored short name alone', async () => {
  const fetch = await loadForm()
  expect((screen.getByLabelText('Short name') as HTMLInputElement).readOnly).toBe(true)
  fetch.mockResolvedValueOnce(response({ doc: goal }))
  changeField(screen.getByLabelText('Name'), { target: { value: 'updated' } })
  submitEdit()
  await screen.findByText('Saved')
  expect(fetch).toHaveBeenLastCalledWith('/data/xp-metrics/7', expect.objectContaining({ method: 'PATCH', credentials: 'include', body: JSON.stringify({ name: 'updated' }) }))
})
test('delete asks first, focuses Cancel, closes on Cancel and Escape, then sends credentials exactly once', async () => {
  const fetch = await loadForm()
  const trigger = screen.getByRole('button', { name: 'Delete goal' })
  fireEvent.click(trigger)
  let dialog = screen.getByRole('dialog', { name: 'Delete “Register”?' })
  expect(within(dialog).getByText('This cannot be undone.')).toBeTruthy()
  expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(fetch).toHaveBeenCalledTimes(2)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(2)
  trigger.focus()
  fireEvent.click(trigger)
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(fetch).toHaveBeenCalledTimes(2)
  fetch.mockResolvedValueOnce(response(goal))
  fireEvent.click(trigger)
  dialog = screen.getByRole('dialog')
  const confirm = within(dialog).getByRole('button', { name: 'Delete' })
  act(() => { confirm.click(); confirm.click() })
  await waitFor(() => expect(push).toHaveBeenCalledWith('/control/collections/xp-metrics'))
  expect(fetch).toHaveBeenLastCalledWith('/data/xp-metrics/7', { method: 'DELETE', credentials: 'include' })
  expect(fetch).toHaveBeenCalledTimes(3)
})
test.each(['save', 'delete', 'load'] as const)('server %s refusals display the mapped permission message', async operation => {
  const denial = { errors: [{ message: 'You may not change goals.' }] }
  let fetch
  if (operation === 'load') {
    fetch = vi.fn(async () => response(denial, 403)); vi.stubGlobal('fetch', fetch)
    render(<GoalsList surface={surface} />)
  } else {
    fetch = await loadForm()
    fetch.mockResolvedValueOnce(response(denial, 403))
    if (operation === 'save') { changeName('Rename'); submitEdit() }
    else {
      fireEvent.click(screen.getByRole('button', { name: 'Delete goal' }))
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    }
  }
  expect((await screen.findByRole('alert')).textContent).toContain("You don't have permission to do this.")
  expect(push).not.toHaveBeenCalled()
})
test('pending submit prevents a duplicate POST and Create goal is the only form action', async () => {
  const fetch = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('fetch', fetch)
  render(<GoalForm surface={surface} />)
  await screen.findByLabelText('Name'); fill()
  const form = screen.getByRole('button', { name: 'Create goal' }).closest('form')!
  fireEvent.submit(form); fireEvent.submit(form)
  expect(fetch).toHaveBeenCalledOnce()
  expect(within(form).getAllByRole('button').filter(button => button.getAttribute('type') === 'submit')).toHaveLength(1)
  expect(screen.queryByRole('link', { name: 'Cancel' })).toBeNull()
})
test('surface dispatches goals and form routes with sources and the shared shell', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => response(url.includes('/7?') ? goal : { docs: [] })))
  function expectShell(labels: string[]) {
    expect(screen.getAllByRole('navigation', { name: 'Breadcrumb' })).toHaveLength(1)
    expect(screen.getAllByRole('main')).toHaveLength(1)
    const main = screen.getByRole('main')
    expect(main.classList.contains('xp-tests-main')).toBe(true)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(labels[labels.length - 1])
    const crumbs = within(shellHeader()).getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(crumbs).getAllByRole('listitem').map(item => item.textContent?.replace('›', ''))).toEqual(labels)
    expect(within(crumbs).getByText(labels[labels.length - 1]!).getAttribute('aria-current')).toBe('page')
    expect(within(crumbs).getByRole('link', { name: 'Tests' }).getAttribute('href')).toBe('/control/collections/xp-experiments')
    expect(screen.getByRole('link', { name: 'Back to admin' }).getAttribute('href')).toBe('/control')
    return crumbs
  }
  const view = render(<TestsSurface {...surface} route="goals" />)
  await screen.findByText('No goals yet. A goal is what a test tries to improve.')
  // Payload's own header carries Tests › Goals on the list view.
  expect(screen.queryByRole('link', { name: 'Tests' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Back to admin' })).toBeNull()
  expect(shellHeader().querySelector('.xp-tests-shell-top')).toBeNull()
  view.rerender(<TestsSurface {...surface} route="goalNew" returnToTest="abc" />)
  await screen.findByLabelText('Name')
  const crumbs = expectShell(['Tests', 'Goals', 'New goal'])
  expect(within(crumbs).getByRole('link', { name: 'Goals' }).getAttribute('href')).toBe('/control/collections/xp-metrics?return=abc')
  openSelect(screen.getByRole('combobox', { name: 'Measured by' }))
  expect(screen.getByRole('option', { name: 'Registrations · once per person' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Create goal' })).toBeTruthy()
  expect(screen.queryByRole('link', { name: 'Cancel' })).toBeNull()
  view.rerender(<TestsSurface {...surface} route="goal" id="7" />)
  await screen.findByDisplayValue('Register')
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Register'))
  const editCrumbs = expectShell(['Tests', 'Goals', 'Register'])
  expect(within(editCrumbs).getByRole('link', { name: 'Goals' }).getAttribute('href')).toBe('/control/collections/xp-metrics')
  changeField(screen.getByLabelText('Name'), { target: { value: 'Unsaved edit' } })
  view.rerender(<TestsSurface {...surface} route="goalNew" />)
  await screen.findByLabelText('Name')
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('')
  expect(screen.queryByRole('button', { name: 'Delete goal' })).toBeNull()
})


test('kind chips cover count and omit missing or unknown kinds; rows link names and none has a menu (delete is on the goal page)', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => response({ docs: url.includes('xp-metrics') ? [
    { ...goal, id: 1, source: 'visits' }, { ...goal, id: 2, name: 'Missing', source: 'gone' },
    { ...goal, id: 3, name: 'Unknown', source: 'unknown' },
  ] : [] })))
  const sources = [...surface.metricSources, { id: 'visits', label: 'Visits', kind: 'count' as const, keyedBy: 'visitor' as const, clientWritable: true },
    { id: 'unknown', label: 'Unknown', kind: 'future' as 'count', keyedBy: 'visitor' as const, clientWritable: true }]
  render(<GoalsList surface={{ ...surface, metricSources: sources }} />)
  const row = (await screen.findByRole('link', { name: 'Register' })).closest('article')!
  expect(within(row).getByText('Every time').classList.contains('xp-tests-kind')).toBe(true)
  expect(within(row).queryByRole('link', { name: 'Open' })).toBeNull()
  expect(document.querySelector('.xp-tests-row-menu')).toBeNull()
  for (const name of ['Missing', 'Unknown']) expect(screen.getByRole('link', { name }).closest('article')!.querySelector('.xp-tests-kind')).toBeNull()
  expect(within(shellHeader()).getByRole('searchbox')).toBeTruthy()
})

test.each([2, 9])('header search filters %s goals by name and can clear no matches', async count => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => response({ docs: url.includes('xp-metrics')
    ? Array.from({ length: count }, (_, id) => ({ ...goal, id, name: `Goal ${id}` })) : [] })))
  render(<GoalsList surface={surface} />)
  await screen.findByRole('link', { name: 'Goal 0' })
  const search = within(shellHeader()).getByRole('searchbox', { name: 'Search goals' })
  changeField(search, { target: { value: '  GOAL 1 ' } })
  expect(screen.getByRole('link', { name: 'Goal 1' })).toBeTruthy()
  expect(screen.queryByRole('link', { name: 'Goal 0' })).toBeNull()
  changeField(search, { target: { value: 'newsletter' } })
  expect(screen.getByText('No goals match “newsletter”.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(screen.getByRole('link', { name: 'Goal 0' })).toBeTruthy()
})

test('the list skeleton leaves out the row menu for readers who cannot manage goals', () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  const { container } = render(<GoalsList surface={{ ...surface, canManage: false }} />)
  const rows = container.querySelectorAll('[data-skeleton] .xp-tests-list > .xp-tests-row')
  expect(rows).toHaveLength(3)
  for (const row of rows) expect(row.querySelector(':scope > .xp-ui-skeleton-bar--button')).toBeNull()
})

test('list shows loading, error Banner and Retry, then recovers', async () => {
  const fetch = vi.fn(async () => response({}, 500))
  vi.stubGlobal('fetch', fetch)
  const { container } = render(<GoalsList surface={surface} />)
  expect(screen.getByRole('status').textContent).toBe('Loading goals…')
  expect(screen.getByRole('status').className).toBe('xp-ui-sr-only')
  // Rows in the list's own shape: a name bar and a detail bar; outside the choose-a-goal flow rows have no "…" button.
  const rows = container.querySelectorAll('[data-skeleton] .xp-tests-list > .xp-tests-row')
  expect(rows).toHaveLength(3)
  for (const row of rows) {
    expect(row.querySelector('.xp-tests-row-name > .xp-ui-skeleton-bar--body')).not.toBeNull()
    expect(row.querySelector('.xp-tests-row-line > .xp-ui-skeleton-bar--line')).not.toBeNull()
    expect(row.querySelector(':scope > .xp-ui-skeleton-bar--button')).toBeNull()
  }
  expect(container.querySelector('.xp-tests-group-head')).toBeNull()
  expect((await screen.findByRole('alert')).classList.contains('xp-ui-banner--error')).toBe(true)
  fetch.mockImplementation(async () => response({ docs: [goal] }))
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('link', { name: 'Register' })).toBeTruthy()
})

test.each(['load', 'save', 'delete'] as const)('a not-found refusal on %s uses the goal sentence', async operation => {
  const denial = response({ errors: [{ code: 'not-found', message: 'Not found' }] }, 404)
  if (operation === 'load') {
    vi.stubGlobal('fetch', vi.fn(async () => denial.clone()))
    render(<GoalForm surface={surface} id="7" />)
  } else {
    const fetch = await loadForm()
    fetch.mockResolvedValueOnce(denial)
    if (operation === 'save') { changeName('Rename'); submitEdit() }
    else {
      fireEvent.click(screen.getByRole('button', { name: 'Delete goal' }))
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    }
  }
  expect(within(await screen.findByRole('alert')).getByText('This goal no longer exists.', { selector: 'p', exact: true }).textContent).toBe('This goal no longer exists.')
  expect(screen.queryByText('This test no longer exists.')).toBeNull()
  expect(push).not.toHaveBeenCalled()
})

test('server validation associates main and Advanced fields and opens Advanced', async () => {
  const fetch = await loadForm()
  fetch.mockResolvedValueOnce(response({ errors: [{ data: { errors: [
    { path: 'name', message: 'Choose another name.' }, { path: 'guardrailThreshold', message: 'Choose a smaller threshold.' },
  ] } }] }, 400))
  changeName('Rename')
  submitEdit()
  await screen.findByText('Choose another name.')
  for (const label of ['Name', 'Warn when it gets worse by (%)']) {
    const input = screen.getByLabelText(label)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.getAttribute('role')).toBe('alert')
  }
  expect(screen.getByLabelText('Warn when it gets worse by (%)').closest('details')!.open).toBe(true)
  expect(screen.getAllByRole('alert').some(element => element.classList.contains('xp-ui-banner--error'))).toBe(true)
})

test('goals use plugin primitives and have no Payload controls or raw controls', () => {
  const dir = fileURLToPath(new NodeURL('../../../src/admin/surface/goals/', import.meta.url))
  for (const file of readdirSync(dir).filter(file => /\.tsx$/.test(file))) {
    const source = readFileSync(join(dir, file), 'utf8')
    expect(source).not.toMatch(/<(?:input|select|button)\b/)
    for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from ['"]@payloadcms\/ui['"]/g)) {
      expect(match[1]!.split(',').map(name => name.trim()).every(name => ['Link', 'useConfig', 'useAuth'].includes(name))).toBe(true)
    }
  }
})

test('all 150 goals render across two pages', async () => {
  const goals = Array.from({ length: 150 }, (_, id) => ({ ...goal, id, name: `Goal ${id}` }))
  const fetch = vi.fn(async (url: string) => {
    const page = Number(new URL(url, 'https://example.test').searchParams.get('page'))
    return response(url.includes('xp-metrics') ? { docs: goals.slice((page - 1) * 100, page * 100), hasNextPage: page < 2 } : { docs: [], hasNextPage: false })
  })
  vi.stubGlobal('fetch', fetch)
  render(<GoalsList surface={surface} />)
  await screen.findByRole('link', { name: 'Goal 149' })
  expect(screen.getAllByRole('article')).toHaveLength(150)
  expect(fetch).toHaveBeenCalledTimes(3)
})

const clickSurface: SurfaceProps = { ...surface, metricSources: [...surface.metricSources,
  { id: 'click:', label: 'A click on the page', kind: 'binomial', keyedBy: 'visitor', clientWritable: true }] }
const slugRule = 'Use 1–64 lowercase letters, numbers, underscores or hyphens, starting with a letter or number.'
const duplicateSlug = 'Another goal already uses this short name. Change it under Advanced.'
async function newClick(name: string) {
  render(<GoalForm surface={clickSurface} />)
  await screen.findByLabelText('Name')
  changeField(screen.getByLabelText('Name'), { target: { value: name } })
  changeField(screen.getByRole('combobox', { name: 'Measured by' }), { target: { value: 'click:' } })
}
test('click goals post their derived source and fixed analysis settings, with Short name under Advanced', async () => {
  const fetch = vi.fn(async () => response({ doc: goal }))
  vi.stubGlobal('fetch', fetch)
  await newClick('Hero CTA')
  expect((screen.getByLabelText('Short name') as HTMLInputElement).value).toBe('hero-cta')
  expect(screen.getByLabelText('Short name').closest('details')).toBeTruthy()
  expect(screen.queryByLabelText('Which is better?')).toBeNull()
  expect(screen.queryByText('Limit very large values')).toBeNull()
  expect(screen.getByRole('combobox', { name: 'Measured by' }).textContent).toBe('A click on the page · once per person')
  fireEvent.click(screen.getByRole('button', { name: 'Create goal' }))
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
  expect(body).toMatchObject({ slug: 'hero-cta', source: 'click:hero-cta', direction: 'increase', capping: { type: null, value: null } })
})
test('click short-name prefill caps at 64 and trims the trailing separator', async () => {
  vi.stubGlobal('fetch', vi.fn())
  await newClick(`${'a'.repeat(63)} bbbb`)
  expect((screen.getByLabelText('Short name') as HTMLInputElement).value).toBe('a'.repeat(63))
  changeField(screen.getByLabelText('Short name'), { target: { value: 'custom' } })
  changeField(screen.getByLabelText('Name'), { target: { value: 'Changed' } })
  expect((screen.getByLabelText('Short name') as HTMLInputElement).value).toBe('custom')
})
test.each(['🚀', 'Hero'])('invalid click slug (%s) opens Advanced with the grammar sentence and sends nothing', async name => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await newClick(name)
  if (name === 'Hero') changeField(screen.getByLabelText('Short name'), { target: { value: 'BAD KEY' } })
  fireEvent.submit(screen.getByRole('button', { name: 'Create goal' }).closest('form')!)
  expect(screen.getByText(slugRule)).toBeTruthy()
  expect(screen.getByLabelText('Short name').closest('details')!.open).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
})
test('server slug errors for click: use authored duplicate copy and open Advanced', async () => {
  const fetch = vi.fn(async () => response({ errors: [{ data: { errors: [{ path: 'slug', message: 'Value must be unique' }] } }] }, 400))
  vi.stubGlobal('fetch', fetch)
  render(<GoalForm surface={clickSurface} />)
  await screen.findByLabelText('Name')
  changeField(screen.getByLabelText('Name'), { target: { value: 'Hero' } })
  changeField(screen.getByRole('combobox', { name: 'Measured by' }), { target: { value: 'click:' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create goal' }))
  expect(await screen.findByText(duplicateSlug)).toBeTruthy()
  expect(document.querySelector('details')!.open).toBe(true)
  expect(screen.queryByText('Value must be unique')).toBeNull()
  // The short name is the same field for every kind, so the error stays until the next save re-checks it.
  changeField(screen.getByRole('combobox', { name: 'Measured by' }), { target: { value: 'signup' } })
  expect(screen.getByText(duplicateSlug)).toBeTruthy()
  expect(screen.getByLabelText('Short name').getAttribute('aria-invalid')).toBe('true')
})
test('server slug errors for signup open Advanced', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => response({ errors: [{ data: { errors: [{ path: 'slug', message: 'Value must be unique' }] } }] }, 400)))
  render(<GoalForm surface={clickSurface} />)
  await screen.findByLabelText('Name')
  fill('Hero')
  fireEvent.click(screen.getByRole('button', { name: 'Create goal' }))
  expect(await screen.findByText(duplicateSlug)).toBeTruthy()
  const shortName = screen.getByLabelText('Short name')
  expect(shortName.getAttribute('aria-invalid')).toBe('true')
  expect(shortName.closest('details')!.open).toBe(true)
  expect(screen.queryByText('Value must be unique')).toBeNull()
})
test('a repeated server slug error reopens Advanced after the click goal disclosure was closed', async () => {
  const duplicateResponse = () => response({ errors: [{ data: { errors: [{ path: 'slug', message: 'Value must be unique' }] } }] }, 400)
  let resolveSave!: (value: Response) => void
  const secondSave = new Promise<Response>(resolve => { resolveSave = resolve })
  const fetch = vi.fn().mockResolvedValueOnce(duplicateResponse()).mockReturnValueOnce(secondSave)
  vi.stubGlobal('fetch', fetch)
  await newClick('Hero')
  fireEvent.click(screen.getByRole('button', { name: 'Create goal' }))
  expect(await screen.findByText(duplicateSlug)).toBeTruthy()
  const details = document.querySelector('details')!
  expect(details.open).toBe(true)
  details.open = false
  fireEvent(details, new Event('toggle'))
  expect(details.open).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Create goal' }))
  expect(fetch).toHaveBeenCalledTimes(2)
  await act(async () => { resolveSave(duplicateResponse()) })
  expect(details.open).toBe(true)
})
test('a saved click source selects the shared click option and the list resolves its kind, the usual one unsaid', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => response(url.includes('/xp-experiments?') ? { docs: [] } : { ...goal, source: 'click:hero-cta' })))
  const view = render(<GoalForm surface={clickSurface} id="7" />)
  await screen.findByLabelText('Name')
  expect((screen.getByRole('combobox', { name: 'Measured by' }) as HTMLButtonElement).value).toBe('click:')
  expect(screen.queryByRole('option', { name: 'click:hero-cta' })).toBeNull()
  view.unmount()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => response({ docs: url.includes('/xp-experiments?') ? [] : [{ ...goal, source: 'click:hero-cta' }] })))
  render(<GoalsList surface={clickSurface} />)
  await screen.findByRole('link', { name: 'Register' })
  // The click source resolves to the shared once-per-person kind, which is the usual case and goes unsaid.
  expect(screen.queryByText('Once per person')).toBeNull()
  expect(screen.queryByText('click:hero-cta')).toBeNull()
})

test('a goal lists the tests that use it with routes, role labels and status', async () => {
  await loadForm([
    { id: 'test/one', name: 'A clearer button', status: 'running', metrics: { primary: 7, secondary: [7], guardrails: [7] } },
    { id: 'second', name: 'A shorter form', status: 'stopped', metrics: { secondary: [7] } },
    { id: 'third', name: 'A shorter heading', status: 'draft', metrics: { guardrails: [7] } },
    { id: 'other', name: 'Not related', status: 'draft', metrics: { primary: 8 } },
    { id: 'later', name: 'A later start', status: 'running', startedAt: '2999-01-01T00:00:00Z', metrics: { primary: 7 } },
  ])
  const list = document.getElementById('xp-goal-usage')!
  // A scheduled start reads as on the Tests list, never "Running".
  expect(within(within(list).getByRole('link', { name: 'A later start' }).closest('li')!).getByText('Main goal · Scheduled')).toBeTruthy()
  expect(within(list).getByRole('heading', { name: 'Used by' })).toBeTruthy()
  expect(within(list).getByRole('link', { name: 'A clearer button' }).getAttribute('href')).toBe('/control/experiments/test%2Fone')
  const running = within(within(list).getByRole('link', { name: 'A clearer button' }).closest('li')!)
  const stopped = within(within(list).getByRole('link', { name: 'A shorter form' }).closest('li')!)
  // Routine statuses are plain text, not badges.
  expect(running.getByText('Main goal · Also tracked · Must not get worse · Running')).toBeTruthy()
  expect(stopped.getByText('Also tracked · Stopped')).toBeTruthy()
  expect(list.querySelector('.xp-ui-status')).toBeNull()
  expect(within(list).getByRole('link', { name: 'A shorter heading' }).getAttribute('href')).toBe('/control/experiments/third')
  expect(within(list).getAllByRole('link')).toHaveLength(4)
  expect(screen.queryByText('Not related')).toBeNull()
  // The usage card says it once; the header does not repeat it.
  expect(within(shellHeader()).queryByText(/In use by/)).toBeNull()
  const help = document.getElementById('xp-goal-used')!
  expect(help.textContent).toBe('To delete this goal, first remove it from the tests that use it.')
  expect(within(help).getByRole('link', { name: 'the tests that use it' }).getAttribute('href')).toBe('#xp-goal-usage')
  expect(within(help).getAllByRole('link')).toHaveLength(1)
})
test('more than five using tests can be expanded and collapsed', async () => {
  await loadForm(Array.from({ length: 7 }, (_, id) => ({ id, name: `Test ${id}`, status: 'draft', metrics: { primary: 7 } })))
  const list = document.getElementById('xp-goal-usage')!
  expect(within(list).getAllByRole('listitem')).toHaveLength(5)
  expect(screen.queryByRole('link', { name: 'Test 6' })).toBeNull()
  const toggle = within(list).getByRole('button', { name: 'Show all 7' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  expect(within(list).getAllByRole('listitem')).toHaveLength(7)
  expect(screen.getByRole('link', { name: 'Test 6' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
  expect(within(list).getAllByRole('listitem')).toHaveLength(5)
})
test('a failed usage read retains existing load-failure behaviour and offers no broken list', async () => {
  const fetch = vi.fn(async (url: string) => url.includes('/xp-experiments?') ? response({}, 500) : response(goal))
  vi.stubGlobal('fetch', fetch)
  render(<GoalForm surface={surface} id="7" />)
  expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load goals. Try again.")
  expect(document.getElementById('xp-goal-usage')).toBeNull()
  expect(screen.queryByText('In use by 0 tests')).toBeNull()
  fetch.mockImplementation(async (url: string) => response(url.includes('/xp-experiments?') ? { docs: [] } : goal))
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByLabelText('Name')
  expect(document.getElementById('xp-goal-usage')).toBeNull()
})

test('new and existing goals share registered source labels, including server-only events', async () => {
  const opts = resolveOptions({ ...sampleOptions(),
    metricSources: [
      { id: 'gift_amount', label: 'Total gifts', kind: 'revenue', keyedBy: 'user', query: async () => [] },
      { id: 'registrations_completed', label: '', kind: 'count', keyedBy: 'user', query: async () => [] },
    ],
    eventSources: [{ name: 'donation_completed', clientWritable: false }, 'newsletter_signup'],
  })
  const props = { ...surface, metricSources: serializeMetricSources(opts) }
  const view = render(<GoalForm surface={props} />)
  await screen.findByLabelText('Name')
  openSelect(screen.getByRole('combobox', { name: 'Measured by' }))
  for (const label of ['Donation completed · once per person', 'Newsletter signup · once per person', 'Total gifts · amount', 'Registrations completed · every time']) {
    expect(screen.getByRole('option', { name: label })).toBeTruthy()
  }
  view.unmount()
  await loadForm([], { ...goal, source: 'events:donation_completed' }, props)
  expect(screen.getByRole('combobox', { name: 'Measured by' }).textContent).toBe('Donation completed · once per person')
})

test('an existing goal saves on blur and serializes edits, showing Saving and then Saved without navigation', async () => {
  const fetch = await loadForm()
  const finish = vi.fn<(value: Response) => void>()
  fetch.mockReturnValueOnce(new Promise(resolve => { finish.mockImplementation(resolve) }))
  changeName('Registration')
  changeName('Registrations')
  expect(fetch).toHaveBeenCalledTimes(2)
  fireEvent.blur(screen.getByLabelText('Name'))
  expect(screen.getByText('Saving…')).toBeTruthy()
  expect(fetch).toHaveBeenCalledTimes(3)
  changeName('Completed registrations')
  fireEvent.blur(screen.getByLabelText('Name'))
  expect(fetch).toHaveBeenCalledTimes(3)
  await act(async () => { finish(response({ doc: { ...goal, name: 'Registrations' } })) })
  expect(await screen.findByText('Saved')).toBeTruthy()
  expect(fetch).toHaveBeenLastCalledWith('/data/xp-metrics/7', expect.objectContaining({
    method: 'PATCH', body: '{"name":"Completed registrations"}',
  }))
  expect((screen.getByLabelText('Short name') as HTMLInputElement).value).toBe('register')
  expect(push).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Cancel' })).toBeNull()
})

test('days display rounds stored hours, preserves the original until edited and only accepts whole days', async () => {
  const fetch = await loadForm([], { ...goal, attributionWindowHours: 37 })
  const days = screen.getByLabelText('Count results for (days)') as HTMLInputElement
  expect(days.value).toBe('1.5')
  changeName('New name')
  submitEdit()
  await screen.findByText('Saved')
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body))).toEqual({ name: 'New name' })
  expect(days.value).toBe('1.5')
  changeField(days, { target: { value: '2.5' } })
  submitEdit()
  expect(screen.getByText('Enter a whole number of days, at least 1.')).toBeTruthy()
  expect(fetch).toHaveBeenCalledTimes(3)
  changeField(days, { target: { value: '3' } })
  submitEdit()
  await screen.findByText('Saved')
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body)).attributionWindowHours).toBe(72)
})

test.each([
  [{ type: 'percentile', value: 0.99 }, 'Limit the largest 1%'],
  [{ type: 'percentile', value: 0.95 }, 'Limit the largest 5%'],
  [{ type: 'absolute', value: 20 }, 'Limit to a fixed amount'],
  [{ type: 'percentile', value: 0.873 }, 'Limit the largest 12.7%'],
  [{ type: null, value: null }, 'Limit the largest 1%'],
] as const)('revenue limits round-trip %j', async (capping, label) => {
  const fetch = await loadForm([], { ...goal, source: 'gift', capping })
  fireEvent.click(screen.getByText('Advanced', { selector: 'summary' }))
  expect(screen.getByRole('heading', { name: 'Limit very large values' })).toBeTruthy()
  const select = screen.getByRole('combobox', { name: 'Limit by' })
  expect(select.textContent).toBe(label)
  if (capping.type === 'absolute') expect((screen.getByLabelText('Fixed amount') as HTMLInputElement).value).toBe('20')
  else expect(screen.queryByLabelText('Fixed amount')).toBeNull()
  openSelect(select)
  expect(screen.getByRole('option', { name: label }).getAttribute('aria-selected')).toBe('true')
  expect(screen.queryByRole('option', { name: "Don't limit" })).toBeNull()
  fireEvent.keyDown(select, { key: 'Escape' })
  changeName('New name')
  submitEdit()
  await screen.findByText('Saved')
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body))).toEqual({ name: 'New name' })
  expect(select.textContent).toBe(label)
})

test('selecting 5% and 1% limits sends the stored collection representation', async () => {
  const fetch = await loadForm([], { ...goal, source: 'gift' })
  fireEvent.click(screen.getByText('Advanced', { selector: 'summary' }))
  const select = screen.getByRole('combobox', { name: 'Limit by' })
  changeField(select, { target: { value: '0.95' } })
  await screen.findByText('Saved')
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body)).capping).toEqual({ type: 'percentile', value: 0.95 })
  changeField(select, { target: { value: '0.99' } })
  await screen.findByText('Saved')
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body)).capping).toEqual({ type: 'percentile', value: 0.99 })
})

test('a yes-or-no goal still shows the disabled Don’t limit choice', async () => {
  await loadForm()
  fireEvent.click(screen.getByText('Advanced', { selector: 'summary' }))
  const select = screen.getByRole<HTMLButtonElement>('combobox', { name: 'Limit by' })
  expect(select.textContent).toBe("Don't limit")
  expect(select.disabled).toBe(true)
})

test('a transient save failure can retry the same edit', async () => {
  const fetch = await loadForm()
  fetch.mockRejectedValueOnce(new Error('offline'))
  changeName('New name')
  fireEvent.blur(screen.getByLabelText('Name'))
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  await screen.findByText('Saved')
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([, init]) => init?.body)).toEqual([
    '{"name":"New name"}', '{"name":"New name"}',
  ])
})

test('edits committed during a save still PATCH after the goal page closes', async () => {
  const fetch = await loadForm()
  let finish!: (value: Response) => void
  fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  changeName('Renamed')
  fireEvent.blur(screen.getByLabelText('Name'))
  changeField(screen.getByLabelText('Count results for (days)'), { target: { value: '14' } })
  fireEvent.blur(screen.getByLabelText('Count results for (days)'))
  cleanup()
  await act(async () => { finish(response({ doc: { ...goal, name: 'Renamed' } })) })
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([, init]) => init?.body)).toEqual([
    '{"name":"Renamed"}', '{"attributionWindowHours":336}',
  ])
})

test('the goals list hands Tests › Goals to the admin header instead of a second breadcrumb row', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => response({ docs: [], hasNextPage: false })))
  render(<AdminTestsSurface {...surface} route="goals" />)
  await screen.findByText('No goals yet. A goal is what a test tries to improve.')
  expect(setStepNav).toHaveBeenLastCalledWith([{ label: 'Tests', url: '/control/collections/xp-experiments' }, { label: 'Goals' }])
  expect(shellHeader().querySelector('.xp-tests-shell-top')).toBeNull()
})

test('on phones a goal row keeps its menu beside the name instead of wrapping it to its own line', () => {
  const css = readFileSync(fileURLToPath(new NodeURL('../../../src/admin/surface/goals/goals.css', import.meta.url)), 'utf8')
  const phone = css.slice(css.indexOf('@media (max-width: 720px)'))
  expect(phone).toMatch(/\.xp-goals \.xp-tests-row \{ grid-template-columns: minmax\(0, 1fr\) auto; \}/)
})

test('a goal page keeps one trail from its loading frame to the loaded page: Tests › Goals › name', async () => {
  let finish!: () => void
  const gate = new Promise<void>(resolve => { finish = resolve })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    await gate
    return response(url.includes('/xp-metrics/') ? goal : { docs: [], hasNextPage: false })
  }))
  const { container } = render(<AdminTestsSurface {...surface} route="goal" id="7" />)
  expect(within(container.querySelector<HTMLElement>('header.xp-tests-shell-header')!).getByRole('navigation').textContent).toBe('Tests›Goals›')
  await act(async () => { finish() })
  await screen.findByDisplayValue('Register')
  expect(within(shellHeader()).getByRole('navigation').textContent).toBe('Tests›Goals›Register')
  expect(setStepNav).toHaveBeenLastCalledWith([{ label: 'Tests', url: '/control/collections/xp-experiments' },
    { label: 'Goals', url: '/control/collections/xp-metrics' }, { label: 'Register' }])
})
