// @vitest-environment jsdom
import '../../../_helpers/popover.js'
import { changeField, openSelect } from '../../../_helpers/select.js'
import { ACTIONS_COPY } from '../../../../src/testSurface/copy/actions.js'
import { COHORT_COPY } from '../../../../src/testSurface/copy/cohorts.js'
import { METRICS_COPY } from '../../../../src/testSurface/copy/metrics.js'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useTestDocument } from '../../../../src/testSurface/surface/useTestDocument.js'
import { ResultsHeader } from '../../../../src/admin/surface/results/ResultsHeader.js'
import { ReadinessBar } from '../../../../src/testSurface/surface/test/ReadinessBar.js'
import { QuickTestActions } from '../../../../src/puck/editor/QuickTestActions.js'
import type { SectionProps } from '../../../../src/testSurface/surface/contracts.js'
const Banner = (props: SectionProps) => <ReadinessBar {...props} onHeightChange={() => {}} />
import * as adminApi from '../../../../src/testSurface/api.js'
import { SaveStatus } from '../../../../src/testSurface/surface/readiness/SaveStatus.js'
import { readinessParts } from '../../../../src/testSurface/surface/readiness/parts.js'
import { expectedConfirm } from '../../../../src/transitions/confirmPhrases.js'
import { resetPayloadUiMock } from '../../_helpers/payloadUiMock.js'
import { props, preflight, doc } from './fixtures.js'
import { readinessCaveats } from '../../../../src/testSurface/surface/readiness/readiness.model.js'
import { Caveats } from '../../../../src/testSurface/surface/readiness/Caveats.js'

/** The bar plus the notes its sections show: the notes never sit in the bar itself. */
function BannerWithNotes(p: SectionProps) {
  return <><Banner {...p} /><div data-testid="notes"><Caveats caveats={readinessCaveats(p.test, p.surface.adminRoute)} /></div></>
}
const bar = () => within(screen.getByRole('region', { name: 'Readiness' }))
const notes = () => within(screen.getByTestId('notes'))

vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); resetPayloadUiMock(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks() })
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const dialogButton = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name }) as HTMLButtonElement
const success = () => response({ doc: {}, revision: 2 })

test.each([
  ['Add a goal', 'Metric not found', 'That goal no longer exists. Choose another goal.'],
  ['Add a goal', 'The phase record was not found.', 'That goal no longer exists. Choose another goal.'],
  ['Let more people in', 'The phase record was not found.', 'This round has changed. Reload the page.'],
  ['Stop', 'Experiment not found', 'This test no longer exists.'],
])('%s names what is missing for a 404: %s', async (action, message, expected) => {
  const p = props({ status: 'running' })
  const fetcher = vi.fn()
  if (action === 'Add a goal') fetcher.mockResolvedValueOnce(response({ docs: [{ id: 4, name: 'New outcome' }] }))
  fetcher.mockResolvedValueOnce(response({ errors: [{ code: 'not-found', message }] }, 404))
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button(action))
  if (action === 'Add a goal') {
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Goal' }) as HTMLButtonElement).disabled).toBe(false))
    openSelect(screen.getByRole('combobox', { name: 'Goal' }))
    await screen.findByRole('option', { name: 'New outcome' })
    changeField(screen.getByRole('combobox', { name: 'Goal' }), { target: { value: '4' } })
  }
  fireEvent.click(dialogButton(action))
  expect((await screen.findByRole('alert')).textContent).toBe(expected)
  expect(p.test.reload).not.toHaveBeenCalled()
  fireEvent.click(dialogButton('Cancel'))
  expect(p.test.reload).toHaveBeenCalledTimes(1)
})

test('exports the complete parts and a ready primary Start for a draft', () => {
  expect(readinessParts.SaveStatus).toBe(SaveStatus)
  render(<Banner {...props()} />)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toBe('Ready to start.')
  expect(button('Start').disabled).toBe(false)
  expect(button('Start').closest('.xp-readiness--ready')).toBeTruthy()
})
test('missing items stay in their sections: the bar counts them, links the first in section order and disables Start with a visible reason', () => {
  render(<Banner {...props({}, { preflight: preflight([{ code: 'no-planned-duration', ok: false }, { code: 'no-primary-metric', ok: false }]) })} />)
  expect(screen.getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([['Fix 2 things before you can start', '#section-win']])
  expect(button('Start').disabled).toBe(true)
  expect(button('Start').closest('[title]')?.getAttribute('title')).toBe('Choose a goal.')
  expect(screen.queryByText('Choose how long to run it.')).toBeNull()
  expect(screen.queryByText('Before you can start:')).toBeNull()
  // The re-check is named in plain words.
  expect(button('Check again')).toBeTruthy()
})
test('block path refusal shows its message and removal line in Who takes part and disables Start', () => {
  render(<Banner {...props({}, { preflight: preflight([{ code: 'block-path-rule', ok: false, detail: { rules: [1] } }]) })} />)
  const message = 'Remove the page-path rule in Who takes part; page block tests run on their page.'
  // The message itself is in Who takes part; the bar points there once.
  expect(screen.queryByText(message)).toBeNull()
  expect(screen.getByRole('link', { name: 'Fix 1 thing before you can start' }).getAttribute('href')).toBe('#section-who')
  expect(button('Start').disabled).toBe(true)
  expect(button('Start').closest('[title]')?.getAttribute('title')).toBe(message)
})
test.each([{ hasUnsaved: true }, { saving: 'saving' as const }])('Start disabled when changes are pending: %j', patch => {
  render(<Banner {...props({}, patch)} />)
  expect(button('Start').disabled).toBe(true)
  expect(button('Start').closest('[title]')?.getAttribute('title')).toBe('saving' in patch
    ? 'Wait for your changes to save.' : 'Finish your edits before starting the test.')
})
test('absent preflight never permits a start; a header refusal has no section link', () => {
  const view = render(<Banner {...props({}, { preflight: null })} />)
  expect(button('Start').disabled).toBe(true)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toContain('Checking readiness…')
  view.rerender(<Banner {...props({}, { preflight: preflight([{ code: 'page-user-unit', ok: false }]) })} />)
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toContain('Whole-page tests count visitors. Create the test again counting visitors.')
})
test('draft Start confirms, locks synchronously, posts once with credentials and reloads on success', async () => {
  let resolve!: (value: Response) => void
  const fetcher = vi.fn().mockReturnValue(new Promise<Response>(done => { resolve = done }))
  vi.stubGlobal('fetch', fetcher)
  const p = props()
  render(<Banner {...p} />)
  const start = button('Start')
  fireEvent.click(start)
  expect(fetcher).not.toHaveBeenCalled()
  const cancel = dialogButton('Cancel')
  expect(document.activeElement).toBe(cancel)
  fireEvent.click(cancel)
  expect(fetcher).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(start)
  fireEvent.click(start)
  const confirm = dialogButton('Start')
  act(() => { confirm.click(); confirm.click() })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher.mock.calls[0]?.[0]).toBe('/custom-api/xp/experiments/xp1/start')
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', credentials: 'include' })
  resolve(success())
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole('dialog')).toBeNull()
})
test('a server refusal appears in the Start confirmation and allows a later attempt', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({ errors: [{ code: 'future-refusal', message: 'Someone else started this test.' }] }, 409)).mockResolvedValueOnce(success())
  vi.stubGlobal('fetch', fetcher)
  const p = props()
  render(<Banner {...p} />)
  fireEvent.click(button('Start'))
  fireEvent.click(dialogButton('Start'))
  expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toBe('Someone else started this test.')
  expect(p.test.reload).toHaveBeenCalledTimes(1)
  fireEvent.click(dialogButton('Start'))
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(2))
})
test.each(['draft', 'stopped'] as const)('a Start access refusal stays in the %s confirmation until dismissal', async status => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ errors: [{ code: 'forbidden' }] }, 403)))
  const p = props({ status })
  render(<Banner {...p} />)
  const label = status === 'stopped' ? 'Start a new round' : 'Start'
  fireEvent.click(button(label))
  fireEvent.click(dialogButton(label))
  const dialog = within(screen.getByRole('dialog'))
  expect((await dialog.findByRole('alert')).textContent).toBe("You don't have permission to do this.")
  expect(dialogButton(label).disabled).toBe(true)
  expect(p.test.reload).not.toHaveBeenCalled()
  fireEvent.click(dialogButton('Cancel'))
  expect(p.test.reload).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
})
test('stopped test shows the date and restart copy, confirms before posting, then reloads', async () => {
  const p = props({ status: 'stopped', stoppedAt: new Date(2026, 10, 1, 12).toISOString() })
  const fetcher = vi.fn().mockResolvedValue(success())
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  expect(screen.getByText('Stopped Nov 1, 2026. You can edit the versions, goal, audience or length. Starting again resets the results.')).toBeTruthy()
  fireEvent.click(button('Start a new round'))
  expect(fetcher).not.toHaveBeenCalled()
  expect(screen.getByText('Visitors will start seeing test versions again. New results go into a new round, and earlier results are kept.')).toBeTruthy()
  act(() => { dialogButton('Start a new round').click(); dialogButton('Start a new round').click() })
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(1))
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})
test('running sentence omits unknown parts and offers the running actions', () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...props({ status: 'running', analysis: null })} />)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toBe('Running')
  expect(screen.getAllByRole('button').map(item => item.textContent)).toEqual(['Pause', 'Add a goal', 'Let more people in', 'Stop'])
  expect(fetcher).not.toHaveBeenCalled()
})
test.each([
  ['2026-11-27T12:01:00', 'about 2 days to go'],
  ['2026-11-28T12:01:00', 'last planned day'],
  ['2026-11-29T12:01:00', 'past the planned end'],
])('the banner and results header show the planned time left on %s', (now, countdown) => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(now).getTime())
  const p = props({ status: 'running', startedAt: new Date(2026, 10, 1, 12).toISOString() })
  render(<><Banner {...p} /><ResultsHeader {...p} roundActions={{}} editOnPage={null} released={null} children={null} /></>)
  expect(screen.getAllByText(`Running since Nov 1, 2026 · ${countdown}`)).toHaveLength(2)
})
test('running people count comes from the summary with results access, once per mount and status', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 2, 12).getTime())
  const fetcher = vi.fn().mockImplementation(async () => response({ xp1: { exposures: 1200, days: 1, verdict: null } }))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ status: 'running', startedAt: new Date(2026, 10, 1, 12).toISOString() })
  p.surface.canReadResults = true
  const view = render(<Banner {...p} />)
  await waitFor(() => expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toContain('1,200 people so far'))
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toMatch(/^Running since Nov 1, 2026 · 1,200 people so far · about \d+ days to go$/)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledWith('/custom-api/xp/experiments/summary?ids=xp1', { method: 'GET', credentials: 'include' })
  view.rerender(<Banner {...p} test={{ ...p.test, doc: { ...p.test.doc!, name: 'New name' } }} />)
  expect(fetcher).toHaveBeenCalledTimes(1)
  view.rerender(<Banner {...p} test={{ ...p.test, doc: { ...p.test.doc!, status: 'stopped' } }} />)
  view.rerender(<Banner {...p} />)
  await waitFor(() => expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toContain('1,200 people so far'))
  expect(fetcher).toHaveBeenCalledTimes(2)
})
test.each(['forbidden', 'missing', 'missing count', 'no body'])('running omits unavailable summary people count: %s', async kind => {
  const fetcher = vi.fn().mockResolvedValue(kind === 'forbidden' ? response({}, 403)
    : kind === 'missing' ? response({}) : kind === 'missing count' ? response({ xp1: { days: 1, verdict: null } }) : new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ status: 'running', analysis: null })
  p.surface.canReadResults = true
  await act(async () => { render(<Banner {...p} />) })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toBe('Running')
  expect(screen.queryByRole('alert')).toBeNull()
})
test.each(['failed response', 'rejection'])('running keeps the successful count after a summary refresh %s', async failure => {
  const p = props({ status: 'running', analysis: null })
  p.surface.canReadResults = true
  const api = adminApi.createApi(p.surface.apiRoute)
  const summary = vi.fn<typeof api.summary>().mockResolvedValueOnce({ ok: true, data: { xp1: { exposures: 1200, days: 1, verdict: null } } })
  if (failure === 'rejection') summary.mockRejectedValueOnce(new Error('Offline'))
  else summary.mockResolvedValueOnce({ ok: false, status: 503, message: 'Unavailable', retryable: true })
  vi.spyOn(adminApi, 'createApi').mockReturnValue({ ...api, summary })
  const view = render(<Banner {...p} resultsVersion={1} />)
  await waitFor(() => expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toBe('Running · 1,200 people so far'))
  await act(async () => { view.rerender(<Banner {...p} resultsVersion={2} />) })
  expect(summary).toHaveBeenCalledTimes(2)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toBe('Running · 1,200 people so far')
})
test('a rejected summary on first load leaves the count unknown', async () => {
  const p = props({ status: 'running', analysis: null })
  p.surface.canReadResults = true
  const api = adminApi.createApi(p.surface.apiRoute)
  const summary = vi.fn<typeof api.summary>().mockRejectedValue(new Error('Offline'))
  vi.spyOn(adminApi, 'createApi').mockReturnValue({ ...api, summary })
  await act(async () => { render(<Banner {...p} />) })
  expect(summary).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toBe('Running')
})
test('running allocation at 100% leaves out "Let more people in" instead of showing it disabled', () => {
  render(<Banner {...props({ status: 'running', allocation: 100 })} />)
  expect(screen.queryByRole('button', { name: 'Let more people in' })).toBeNull()
  expect(screen.queryByText('Everyone already takes part.')).toBeNull()
  expect(screen.getAllByRole('button').map(item => item.textContent)).toEqual(['Pause', 'Add a goal', 'Stop'])
})
test('Stop uses the established confirmation and displays a refusal inside the dialog', async () => {
  const fetcher = vi.fn().mockResolvedValue(response({ errors: [{ message: 'This test was already stopped.' }] }, 409))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ status: 'running', phase: 2 })
  render(<Banner {...p} />)
  fireEvent.click(button('Stop'))
  expect(document.activeElement).toBe(dialogButton('Cancel'))
  expect(screen.getByText('Visitors will go back to Original. The test stops collecting data and keeps its results. Starting again begins a new round.')).toBeTruthy()
  fireEvent.click(dialogButton('Stop'))
  expect(JSON.parse(fetcher.mock.calls[0]?.[1].body)).toEqual({ phase: 2 })
  expect((await screen.findByRole('alert')).textContent).toBe('This test was already stopped.')
  expect(p.test.reload).toHaveBeenCalledTimes(1)
})
test('decided uses saved winner label and model actions, including typed discard and Archive after content', async () => {
  const p = props({ status: 'decided', decidedAt: new Date(2026, 10, 1, 12).toISOString(),
    arms: [...doc.arms, { key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 0 }],
    decision: { winnerArm: 'variantA', contentReport: { docs: [{ collection: 'pages', id: 1, ok: true }] } } })
  const fetcher = vi.fn().mockResolvedValue(success())
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toBe('Decided Nov 1, 2026: Short headline.')
  for (const name of ['Make it the content', 'Release holdout', 'Discard winner', 'Finish archiving']) expect(button(name)).toBeTruthy()
  fireEvent.click(button('Discard winner'))
  expect(dialogButton('Discard winner').classList.contains('xp-ui-button--danger')).toBe(true)
  expect(dialogButton('Discard winner').disabled).toBe(true)
  changeField(screen.getByLabelText('Confirmation'), { target: { value: expectedConfirm('discard', 'Short headline') } })
  fireEvent.click(dialogButton('Discard winner'))
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(1))
  expect(JSON.parse(fetcher.mock.calls[0]?.[1].body)).toEqual({ mode: 'discard', confirmation: 'discard winner' })
})
test.each(['Release holdout', 'Finish archiving'])('%s routes to the corresponding transition and reloads', async name => {
  const p = props({ status: 'decided', arms: [...doc.arms, { key: 'holdout', kind: 'holdout', label: 'Holdout', weight: 0 }],
    decision: { winnerArm: 'variantA', contentReport: { docs: [{ collection: 'pages', id: 1, ok: true }] } } })
  const fetcher = vi.fn().mockResolvedValue(response({ doc: {}, revision: 2, docs: [{ collection: 'pages', id: 1, ok: true }] }))
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button(name))
  fireEvent.click(dialogButton(name))
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(1))
  const endpoint = name === 'Release holdout' ? 'release-holdout' : 'archive'
  expect(fetcher.mock.calls[0]?.[0]).toBe(`/custom-api/xp/experiments/xp1/${endpoint}`)
})
test.each([true, false])('make-content shows its per-document report until Done, including full success: %s', async ok => {
  const p = props({ status: 'decided', decision: { winnerArm: 'variantA' } })
  const fetcher = vi.fn().mockResolvedValue(response({ docs: [
    { collection: 'pages', id: 1, ok: true }, { collection: 'pages', id: 2, ok, ...(ok ? {} : { error: 'Locked by another editor.' }) },
  ] }))
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button('Make it the content'))
  act(() => { dialogButton('Make it the content').click(); dialogButton('Make it the content').click() })
  expect(await screen.findByText('pages/1: Updated')).toBeTruthy()
  expect(screen.getByText(ok ? 'pages/2: Updated' : `pages/2: Failed — ${ACTIONS_COPY.contentReasons['update-failed']}`)).toBeTruthy()
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher.mock.calls[0]?.[0]).toBe('/custom-api/xp/experiments/xp1/make-content')
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(dialogButton('Done').disabled).toBe(false)
  fireEvent.click(dialogButton('Done'))
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole('dialog')).toBeNull()
})
test('archived has no actions; read-only users get status without mutation controls', () => {
  const view = render(<Banner {...props({ status: 'archived' })} />)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toBe('Archived.')
  expect(screen.queryByRole('button')).toBeNull()
  const p = props({ status: 'running' })
  view.rerender(<Banner {...p} surface={{ ...p.surface, canManage: false }} />)
  expect(screen.queryByRole('button')).toBeNull()
})
test('allocate validates strictly upwards, posts once, and reloads', async () => {
  const p = props({ status: 'running', phase: 2 })
  let resolve!: (value: Response) => void
  const fetcher = vi.fn().mockReturnValue(new Promise<Response>(done => { resolve = done }))
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button('Let more people in'))
  const field = screen.getByLabelText('How many people take part (%)')
  changeField(field, { target: { value: '40' } })
  expect(dialogButton('Let more people in').disabled).toBe(true)
  changeField(field, { target: { value: '60' } })
  act(() => { dialogButton('Let more people in').click(); dialogButton('Let more people in').click() })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(JSON.parse(fetcher.mock.calls[0]?.[1].body)).toEqual({ allocation: 60, phase: 2 })
  expect(fetcher.mock.calls[0]?.[0]).toBe('/custom-api/xp/experiments/xp1/allocate')
  resolve(success())
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(1))
})
test.each(['secondary', 'guardrail'])('metric adapter excludes attached goals and allows only a %s addition', async role => {
  const p = props({ status: 'running' })
  const fetcher = vi.fn().mockResolvedValueOnce(response({ docs: [{ id: 1, name: 'Main' }, { id: 2, name: 'Attached' }, { id: 3, name: 'Guardrail' }, { id: 4, name: 'New outcome' }] })).mockResolvedValueOnce(success())
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button('Add a goal'))
  expect(screen.getByRole('dialog', { name: 'Add a goal' })).toBeTruthy()
  // The title says it; no line restates it, and no instruction sits under the empty select.
  expect(screen.queryByText('Add a goal to track alongside the main goal.')).toBeNull()
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Goal' }) as HTMLButtonElement).disabled).toBe(false))
  expect(screen.queryByText('Choose a goal to add it to this test.')).toBeNull()
  openSelect(screen.getByRole('combobox', { name: 'Goal' }))
  await screen.findByRole('option', { name: 'New outcome' })
  expect(screen.queryByRole('option', { name: 'Main' })).toBeNull()
  expect(screen.queryByRole('option', { name: 'Attached' })).toBeNull()
  expect(openSelect(screen.getByRole('combobox', { name: 'Goal' })).queryByRole('option', { name: 'Guardrail' })).toBeNull()
  expect(openSelect(screen.getByRole('combobox', { name: 'Goal' })).queryAllByRole('option').map(option => option.dataset.value)).not.toContain('3')
  const roles = openSelect(screen.getByRole('combobox', { name: 'How it counts' }))
  expect(roles.getAllByRole('option').map(option => option.textContent)).toEqual(['Main goal', 'Also tracked', 'Must not get worse'])
  expect(roles.getByRole('option', { name: 'Main goal' }).getAttribute('aria-disabled')).toBe('true')
  changeField(screen.getByRole('combobox', { name: 'Goal' }), { target: { value: '4' } })
  changeField(screen.getByRole('combobox', { name: 'How it counts' }), { target: { value: role } })
  act(() => { dialogButton('Add a goal').click(); dialogButton('Add a goal').click() })
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(1))
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(fetcher.mock.calls[1]?.[0]).toBe('/custom-api/xp/experiments/xp1/add-metric')
  expect(JSON.parse(fetcher.mock.calls[1]?.[1].body)).toEqual({ metric: 4, role })
})
test.each([['idle', 'Saved'], ['saving', 'Saving…'], ['saved', 'Saved'], ['error', "Couldn't save — see the highlighted field"]] as const)('SaveStatus %s', (saving, sentence) => {
  render(<SaveStatus test={props({}, { saving }).test} />)
  if (sentence) expect(screen.getByText(sentence)).toBeTruthy()
  else expect(screen.queryByRole('status')).toBeNull()
})
test('preflight error has a guarded retry that refreshes only the readiness check', async () => {
  const p = props({}, { preflightError: "Couldn't check readiness. Try again." })
  render(<SaveStatus test={p.test} />)
  expect(screen.getByRole('alert').textContent).toBe("Couldn't check readiness. Try again.")
  act(() => { button('Try again').click(); button('Try again').click() })
  await waitFor(() => expect(p.test.refreshPreflight).toHaveBeenCalledTimes(1))
  expect(p.test.reload).not.toHaveBeenCalled()
})
test('readiness retry is available with staged changes and does not reload the document', async () => {
  const p = props({}, { preflightError: "Couldn't check readiness. Try again.", hasUnsaved: true })
  render(<SaveStatus test={p.test} />)
  expect(button('Try again').disabled).toBe(false)
  await act(async () => { button('Try again').click() })
  expect(p.test.refreshPreflight).toHaveBeenCalledOnce()
  expect(p.test.reload).not.toHaveBeenCalled()
})


test('retained passing preflight never enables Start after a failed readiness refresh', () => {
  render(<Banner {...props({}, { preflight: preflight([{ code: 'no-primary-metric', ok: true }]), preflightError: "Couldn't check readiness. Try again." })} />)
  expect(screen.getByRole('alert').textContent).toBe("Couldn't check readiness. Try again.")
  expect(button('Start').disabled).toBe(true)
  expect(button('Start').closest('[title]')?.getAttribute('title')).toBe("Couldn't check readiness. Try again.")
  expect(button('Start').closest('.xp-readiness--ready')).toBeNull()
})
test('an open restart confirmation follows a later readiness refusal or refresh failure', () => {
  const p = props({ status: 'stopped' })
  const view = render(<Banner {...p} />)
  fireEvent.click(button('Start a new round'))
  expect(dialogButton('Start a new round').disabled).toBe(false)
  view.rerender(<Banner {...p} test={{ ...p.test, preflightError: "Couldn't check readiness. Try again." }} />)
  expect(dialogButton('Start a new round').disabled).toBe(true)
  view.rerender(<Banner {...p} test={{ ...p.test, preflight: preflight([{ code: 'no-primary-metric', ok: false }]) }} />)
  expect(dialogButton('Start a new round').disabled).toBe(true)
})
test('Start stays disabled while the readiness check after a save is still running', () => {
  render(<Banner {...props({}, { preflight: preflight([{ code: 'no-primary-metric', ok: true }]), preflightPending: true })} />)
  expect(screen.getAllByRole('status').find(node => node.tagName !== 'SPAN')!.textContent).toContain('Ready to start.')
  expect(button('Start').disabled).toBe(true)
})


test('unchecked version pages warn in Versions while Start stays enabled', () => {
  render(<BannerWithNotes {...props({}, { preflight: preflight([{ code: 'page-targets-unchecked', ok: true, warning: true }]) })} />)
  expect(notes().getByText("Version pages aren't checked; make sure each one is published.")).toBeTruthy()
  expect(bar().queryByText("Version pages aren't checked; make sure each one is published.")).toBeNull()
  expect(readinessCaveats(props({}, { preflight: preflight([{ code: 'page-targets-unchecked', ok: true, warning: true }]) }).test, '/admin')[0]!.section).toBe('versions')
  expect(button('Start').disabled).toBe(false)
})

test.each(['draft', 'running', 'decided'] as const)('readiness warnings apply to the current status without blocking Start (%s)', status => {
  const p = props({ status }, { preflight: preflight([
    { code: 'make-content-unsupported', ok: true, warning: true, detail: 'Landing page' },
    { code: 'version-identical', ok: true, warning: true, detail: { arm: 'variantA' } },
  ]) })
  render(<BannerWithNotes {...p} />)
  expect(notes().getByText("Landing page has more than one language, so Make it the content isn't available for it; you'll copy the winning version by hand.")).toBeTruthy()
  expect(Boolean(notes().queryByText(/Short headline looks the same as Original/))).toBe(status === 'draft')
  expect(bar().queryByText(/more than one language/)).toBeNull()
  if (status === 'draft') expect((screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(false)
})

test('Escape during a busy transition does not prevent dismissal after its refusal', async () => {
  let resolve!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>(done => { resolve = done })))
  render(<Banner {...props({ status: 'running' })} />)
  fireEvent.click(button('Stop'))
  expect(dialogButton('Stop').classList.contains('xp-ui-button--danger')).toBe(true)
  fireEvent.click(dialogButton('Stop'))
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.getByRole('dialog')).toBeTruthy()
  await act(async () => { resolve(response({ errors: [{ message: 'Refused.' }] }, 409)) })
  expect(await screen.findByRole('alert')).toBeTruthy()
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('make-content Dismiss/Undo and Finish use the surface API and existing archive reload', async () => {
  const p = props({ status: 'decided', decision: { winnerArm: 'variantA' } })
  const entry = { collection: 'pages', id: 2, ok: false, error: 'locked' }
  const dismissed = { ...entry, dismissedAt: '2026-11-03T12:00:00Z' }
  let resolveDismiss!: (value: Response) => void
  const fetcher = vi.fn().mockResolvedValueOnce(response({ doc: {}, revision: 2, docs: [entry] }))
    .mockReturnValueOnce(new Promise<Response>(resolve => { resolveDismiss = resolve }))
    .mockResolvedValueOnce(response({ doc: { decision: { contentReport: { docs: [entry] } } } }))
    .mockResolvedValueOnce(response({ doc: { decision: { contentReport: { docs: [dismissed] } } } }))
    .mockResolvedValueOnce(success())
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button('Make it the content'))
  fireEvent.click(dialogButton('Make it the content'))
  const dismiss = await screen.findByRole('button', { name: 'Dismiss pages/2' })
  act(() => { dismiss.click(); dismiss.click() })
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(dialogButton('Done').getAttribute('aria-disabled')).toBe('true')
  resolveDismiss(response({ doc: { decision: { contentReport: { docs: [dismissed] } } } }))
  fireEvent.click(await screen.findByRole('button', { name: 'Undo dismiss pages/2' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss pages/2' }))
  const finish = await screen.findByRole('button', { name: 'Finish archiving' })
  expect(finish.classList.contains('xp-ui-button--danger')).toBe(true)
  act(() => { finish.click(); finish.click() })
  await waitFor(() => expect(p.test.reload).toHaveBeenCalledTimes(5))
  expect(fetcher.mock.calls.map(call => call[0])).toEqual([
    '/custom-api/xp/experiments/xp1/make-content',
    '/custom-api/xp/experiments/xp1/content-report/dismiss',
    '/custom-api/xp/experiments/xp1/content-report/restore',
    '/custom-api/xp/experiments/xp1/content-report/dismiss',
    '/custom-api/xp/experiments/xp1/archive',
  ])
  expect(JSON.parse(fetcher.mock.calls[4]?.[1].body)).toEqual({ mode: 'after-content' })
})

test('surface clears a stale retry error as soon as Dismiss starts', async () => {
  const p = props({ status: 'decided', decision: { winnerArm: 'variantA' } })
  const entry = { collection: 'pages', id: 2, ok: false, error: 'locked' }
  let dismiss!: (value: Response) => void
  const fetcher = vi.fn().mockResolvedValueOnce(response({ doc: {}, revision: 2, docs: [entry] }))
    .mockResolvedValueOnce(response({ errors: [{ code: 'commit-unverified' }] }, 500))
    .mockReturnValueOnce(new Promise<Response>(resolve => { dismiss = resolve }))
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button('Make it the content'))
  fireEvent.click(dialogButton('Make it the content'))
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss pages/2' }))
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => { dismiss(response({ doc: { decision: { contentReport: { docs: [{ ...entry, dismissedAt: '2026-11-03T12:00:00Z' }] } } } })) })
})

test.each([false, true])('surface uses the returned archived status to hide Finish (after Retry=%s)', async retry => {
  const p = props({ status: 'decided', decision: { winnerArm: 'variantA' } })
  const entry = { collection: 'pages', id: 1, ok: false }
  const fetcher = vi.fn()
  if (retry) fetcher.mockResolvedValueOnce(response({ doc: { status: 'decided' }, docs: [entry] }))
  fetcher.mockResolvedValueOnce(response({ doc: { status: 'archived' }, docs: [{ ...entry, ok: true }] }))
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button('Make it the content'))
  fireEvent.click(dialogButton('Make it the content'))
  if (retry) fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await screen.findByText('pages/1: Updated')
  expect(screen.queryByRole('button', { name: 'Finish archiving' })).toBeNull()
  expect(dialogButton('Done')).toBeTruthy()
})

test('Add a goal lists all 150 unattached metrics across two pages', async () => {
  const goals = Array.from({ length: 150 }, (_, index) => ({ id: index + 10, name: `Goal ${index}` }))
  const fetch = vi.fn(async (url: string) => {
    const page = Number(new URL(url, 'https://example.test').searchParams.get('page'))
    return response({ docs: goals.slice((page - 1) * 100, page * 100), hasNextPage: page < 2 })
  })
  vi.stubGlobal('fetch', fetch)
  render(<Banner {...props({ status: 'running' })} />)
  fireEvent.click(button('Add a goal'))
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Goal' }) as HTMLButtonElement).disabled).toBe(false))
  openSelect(screen.getByRole('combobox', { name: 'Goal' }))
  await screen.findByRole('option', { name: 'Goal 149' })
  expect(openSelect(screen.getByRole('combobox', { name: 'Goal' })).getAllByRole('option')).toHaveLength(151)
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('click fairness warnings and outside-goal notes belong to What counts as a win, unchecked placements to Versions, and none sit in the bar', () => {
  const checked = preflight([
    { code: 'goal-in-some-versions', ok: true, warning: true, detail: [{ metricId: 4, name: 'Join' }] },
    { code: 'placement-unchecked', ok: true, warning: true, detail: { path: '/landing' } },
  ])
  checked.goalNotes = [{ metricId: 5, message: "Heads up: the click goal “Sign up” is outside this test's block, so every version shows the same button. The test can still start. To compare different buttons, move the goal inside each version." }]
  const p = props({}, { preflight: checked })
  render(<BannerWithNotes {...p} />)
  const fairness = "Join appears in some versions but not all, so the comparison wouldn't be fair. Add it to every version, or choose another goal."
  const placement = "/landing couldn't be checked, so the test can't confirm every version shows the same goals. Check that you can open it."
  for (const sentence of [fairness, placement, checked.goalNotes[0]!.message]) {
    expect(notes().getByText(sentence)).toBeTruthy()
    expect(bar().queryByText(sentence)).toBeNull()
  }
  expect(readinessCaveats(p.test, '/admin').map(({ sentence, section, metricId }) => [sentence, section, metricId])).toEqual([
    [fairness, 'win', undefined], [placement, 'versions', undefined], [checked.goalNotes[0]!.message, 'win', '5'],
  ])
}, 5_000) // Measured 6 ms locally; cap exceeds 3×.

test('the setup bar leaves the browser warning to the goal and Start dialog', () => {
  render(<Banner {...props({}, { preflight: { ...preflight(), browserWritablePrimaryId: 1 } })} />)
  expect(screen.queryByText(METRICS_COPY.browserWritablePrimary)).toBeNull()
  expect(button('Start').disabled).toBe(false)
})

test.each([
  { surface: 'editor sidebar', Readiness: QuickTestActions },
])('the $surface goal reporting warning follows the current status and selected goal', ({ Readiness }) => {
  const checked = { ...preflight(), browserWritablePrimaryId: 1 }
  const view = render(<Readiness {...props({}, { preflight: checked })} />)
  expect(screen.getByText(METRICS_COPY.browserWritablePrimary)).toBeTruthy()
  expect(button('Start').disabled).toBe(false)
  view.rerender(<Readiness {...props({}, { preflight: checked, statusReadPending: true })} />)
  expect(screen.queryByText(METRICS_COPY.browserWritablePrimary)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
  view.rerender(<Readiness {...props({}, { preflight: checked, statusReadPending: false })} />)
  expect(screen.getByText(METRICS_COPY.browserWritablePrimary)).toBeTruthy()
  expect(button('Start').disabled).toBe(false)
  view.rerender(<Readiness {...props({ metrics: { primary: 2 } }, { preflight: checked })} />)
  expect(screen.queryByText(METRICS_COPY.browserWritablePrimary)).toBeNull()
  expect(button('Start').disabled).toBe(false)
})

test('add-goal dialog shows all three response warnings until Done with real document reloads', async () => {
  const p = props({ status: 'running' })
  const readDocument = vi.fn(() => response(p.test.doc))
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/xp-experiments/')) return readDocument()
    if (url.endsWith('/preflight')) return response(preflight())
    if (init?.method === 'POST') return response({ doc: {}, revision: 2, warnings: [
      { code: 'goal-in-some-versions', detail: { metricId: 4, name: 'Join' } }, { code: 'goal-added-mid-test', detail: { metricId: 4 } },
      { code: 'placement-unchecked', detail: { collection: 'pages', id: 9, path: '/unreadable' } },
    ] })
    return response({ docs: [{ id: 4, name: 'Join' }] })
  }))
  function Host() {
    const test = useTestDocument('xp1', p.surface)
    return <Banner test={test} surface={p.surface} />
  }
  render(<Host />)
  fireEvent.click(await screen.findByRole('button', { name: 'Add a goal' }))
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Goal' }) as HTMLButtonElement).disabled).toBe(false))
  openSelect(screen.getByRole('combobox', { name: 'Goal' }))
  await screen.findByRole('option', { name: 'Join' })
  changeField(screen.getByRole('combobox', { name: 'Goal' }), { target: { value: '4' } })
  fireEvent.click(dialogButton('Add a goal'))
  expect(await screen.findByText("Clicks before this goal was added aren't counted (the same for every version).")).toBeTruthy()
  expect(within(screen.getByRole('dialog')).getByText("Join appears in some versions but not all, so the comparison wouldn't be fair. Add it to every version, or choose another goal.")).toBeTruthy()
  expect(within(screen.getByRole('dialog')).getByText("/unreadable couldn't be checked, so the test can't confirm every version shows the same goals. Check that you can open it.")).toBeTruthy()
  await waitFor(() => expect(readDocument).toHaveBeenCalledTimes(2))
  expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Add a goal' })).toBeNull()
  fireEvent.click(dialogButton('Done'))
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => expect(readDocument).toHaveBeenCalledTimes(2))
}, 5_000) // Measured 105 ms locally with real reloads; cap exceeds 3×.

test('placement warnings name and link page and block placements from preflight without lookups', () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
  const p = props({}, { preflight: { ...preflight([
    { code: 'placement-unchecked', ok: true, warning: true, detail: { collection: 'pages', path: '/landing' } },
    { code: 'placement-unchecked', ok: true, warning: true, detail: { collection: 'posts', id: 9 } },
    { code: 'placement-unchecked', ok: true, warning: true, detail: {} },
  ]), pagePlacements: [{ collection: 'pages', arm: 'control', path: '/landing', title: 'Landing title', id: 1, published: true, editorUrl: '/edit/landing' }], placements: [{ collection: 'posts', id: 9, title: 'Article title', ok: true }] } })
  render(<BannerWithNotes {...p} />)
  expect(notes().getByRole('link', { name: /Landing title couldn't be checked/ }).getAttribute('href')).toBe('/edit/landing')
  expect(notes().getByRole('link', { name: /Article title couldn't be checked/ }).getAttribute('href')).toBe('/admin/collections/posts/9')
  expect(notes().getByText(/This page couldn't be checked/)).toBeTruthy()
  expect(bar().queryByText(/couldn't be checked/)).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})

test('add-goal warnings use preflight titles and document links without a placement lookup', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({ docs: [{ id: 4, name: 'New outcome' }] })).mockResolvedValueOnce(response({ doc: {}, revision: 2, warnings: [{ code: 'placement-unchecked', detail: { collection: 'pages', path: '/landing' } }] }))
  vi.stubGlobal('fetch', fetcher)
  const p = props({ status: 'running' }, { preflight: { ...preflight([]), pagePlacements: [{ collection: 'pages', arm: 'control', path: '/landing', title: 'Landing title', id: 1, published: true, editorUrl: '/edit/landing' }] } })
  render(<Banner {...p} />)
  fireEvent.click(button('Add a goal'))
  await waitFor(() => expect((screen.getByRole('combobox', { name: 'Goal' }) as HTMLButtonElement).disabled).toBe(false))
  openSelect(screen.getByRole('combobox', { name: 'Goal' }))
  await screen.findByRole('option', { name: 'New outcome' })
  changeField(screen.getByRole('combobox', { name: 'Goal' }), { target: { value: '4' } })
  fireEvent.click(dialogButton('Add a goal'))
  expect((await screen.findByRole('link', { name: /Landing title couldn't be checked/ })).getAttribute('href')).toBe('/edit/landing')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

test('an unknown failing readiness code links Review setup to the first section', () => {
  const p = props({}, { preflight: preflight([{ code: 'future-code', ok: false }] as unknown as ReturnType<typeof preflight>['checks']) })
  render(<Banner {...p} />)
  expect(screen.getByRole('link', { name: 'Fix 1 thing before you can start' }).getAttribute('href')).toBe('#section-what')
  expect(button('Start').closest('[title]')?.getAttribute('title')).toBe('Review setup')
  expect((screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true)
})

test('a pending Start shows visible progress and marks its action busy', async () => {
  let finish!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve })))
  render(<Banner {...props()} />)
  fireEvent.click(button('Start'))
  fireEvent.click(dialogButton('Start'))
  expect(within(screen.getByRole('dialog')).getByText('Saving this change…')).toBeTruthy()
  expect(dialogButton('Start').getAttribute('aria-busy')).toBe('true')
  await act(async () => finish(response({ doc: { ...doc, status: 'running' }, revision: 1 })))
})

test('an open Start confirmation distinguishes checking, blockers and a failed read', async () => {
  const { ConfirmAction } = await import('../../../../src/testSurface/surface/readiness/ActionDialogs.js')
  const { availableActions } = await import('../../../../src/testSurface/actions/actions.model.js')
  const p = props({ status: 'stopped' })
  const action = availableActions({ status: 'stopped', kind: 'block', arms: p.test.doc!.arms, canManage: true }).find(action => action.id === 'start')!
  const confirm = () => <ConfirmAction {...p} action={action} winnerLabel="Original" onClose={() => {}} />
  p.test.preflightPending = true
  const view = render(confirm())
  expect(screen.queryByText('Checking readiness…')).toBeNull()
  expect((screen.getByRole('button', { name: 'Start a new round' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByText("Couldn't check readiness. Try again.")).toBeNull()
  p.test.preflightPending = false
  p.test.preflight = preflight([{ code: 'no-primary-metric', ok: false }])
  view.rerender(confirm())
  expect(screen.getByText('Choose a goal.')).toBeTruthy()
  p.test.preflightError = "Couldn't check readiness. Try again."
  view.rerender(confirm())
  expect(screen.getByText("Couldn't check readiness. Try again.")).toBeTruthy()
})

test.each([
  ['cohort-source-invalid', 'Check the earlier test, round, versions and goal for this audience.'],
  ['cohort-cycle', 'An earlier test in this audience also depends on this test.'],
  ['cohort-source-open', "To use people who didn't complete a goal, wait until 24 hours after the earlier round ends."],
  ['cohort-lookup-missing', COHORT_COPY.lookup],
  ['cohort-build-timeout', 'This audience needs more time. Build the audience, then start the test.'],
] as const)('readiness links %s to the affected row', (code, sentence) => {
  const p = props({}, { preflight: preflight([{ code, ok: false, detail: { rule: 2 } }]) })
  render(<><Banner {...p} /><div id="section-who"><div id="xp-targeting-2" tabIndex={-1} /></div></>)
  expect(button('Start').closest('[title]')?.getAttribute('title')).toBe(sentence)
  const link = screen.getByRole('link', { name: 'Fix 1 thing before you can start' })
  expect(link.getAttribute('href')).toBe('#xp-targeting-2')
  fireEvent.click(link)
  expect(document.activeElement?.id).toBe('xp-targeting-2')
})

test.each([true, false])('Build the audience refreshes readiness on success and shows refusal on failure (%s)', async ok => {
  const p = props({}, { preflight: preflight([{ code: 'cohort-build-timeout', ok: false }]) })
  let finish!: (response: Response) => void
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
  vi.stubGlobal('fetch', fetcher)
  const view = render(<Banner {...p} />)
  fireEvent.click(button('Build the audience'))
  fireEvent.click(dialogButton('Build the audience'))
  expect(screen.getByText('Building the audience… this can take up to a minute')).toBeTruthy()
  expect(fetcher).toHaveBeenCalledWith('/custom-api/xp/experiments/xp1/build-cohorts', expect.objectContaining({ method: 'POST', body: '{}' }))
  await act(async () => finish(ok ? response({ cohorts: [] }) : response({ errors: [{ code: 'cohort-source-open', message: 'refused' }] }, 422)))
  if (ok) {
    expect(p.test.refreshPreflight).toHaveBeenCalledWith(true)
    view.rerender(<Banner {...p} test={{ ...p.test, preflight: preflight() }} />)
    expect(button('Start').disabled).toBe(false)
  } else {
    expect(screen.getByRole('alert').textContent).toMatch(/wait until 24 hours/)
  }
})

test('a failed build after a Start timeout leaves recovery available until a build succeeds', async () => {
  const p = props()
  const fetcher = vi.fn()
    .mockResolvedValueOnce(response({ errors: [{ code: 'cohort-build-timeout', message: 'timeout' }] }, 409))
    .mockResolvedValueOnce(response({ errors: [{ code: 'cohort-source-open', message: 'refused' }] }, 422))
    .mockResolvedValueOnce(response({ cohorts: [] }))
  vi.stubGlobal('fetch', fetcher)
  render(<Banner {...p} />)
  fireEvent.click(button('Start'))
  fireEvent.click(dialogButton('Start'))
  await within(screen.getByRole('dialog')).findByRole('button', { name: 'Build the audience' })
  fireEvent.click(dialogButton('Build the audience'))
  await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toMatch(/wait until 24 hours/))
  expect(dialogButton('Start').disabled).toBe(true)
  fireEvent.click(dialogButton('Build the audience'))
  await waitFor(() => expect(dialogButton('Start').disabled).toBe(false))
  expect(p.test.refreshPreflight).toHaveBeenCalledTimes(3)
})

test.each([
  [true, METRICS_COPY.clickPrimary],
  [false, METRICS_COPY.browserWritablePrimary],
] as const)('the Start dialog gives a browser-written main goal one plain sentence, with the click wording for a click goal (%s)', (click, sentence) => {
  render(<Banner {...props({}, { preflight: { ...preflight(), browserWritablePrimaryId: 1, ...(click ? { browserWritablePrimaryClick: true as const } : {}) } })} />)
  fireEvent.click(button('Start'))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText(sentence).tagName).toBe('P')
  expect(dialog.queryByRole('list')).toBeNull()
})
