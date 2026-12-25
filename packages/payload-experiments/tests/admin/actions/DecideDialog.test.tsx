// @vitest-environment jsdom
import '../../_helpers/popover.js'
import { changeField, openSelect } from '../../_helpers/select.js'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { DecideDialog } from '../../../src/testSurface/actions/DecideDialog.js'
import { reloadPage } from '../../../src/testSurface/reload.js'
import { expectedConfirm } from '../../../src/transitions/confirmPhrases.js'
import T1 from '../../_fixtures/snapshots/T1.json'
import T2 from '../../_fixtures/snapshots/T2.json'
import T3 from '../../_fixtures/snapshots/T3.json'
import T7 from '../../_fixtures/snapshots/T7.json'
import T4 from '../../_fixtures/snapshots/T4.json'
import T9 from '../../_fixtures/snapshots/T9.json'

vi.mock('../../../src/testSurface/reload.js', () => ({ reloadPage: vi.fn() }))
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const arms = [{ key: 'control' }, { key: 'variantA' }, { key: 'holdout' }]
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const submitButton = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Decide( anyway)?$/ })
function chooseAndConfirm() {
  changeField(screen.getByRole('combobox', { name: 'Winning version' }), { target: { value: 'variantA' } })
  changeField(screen.getByLabelText(/^Decision note/), { target: { value: 'We reviewed this.' } })
  changeField(screen.getByLabelText('Confirmation'), { target: { value: expectedConfirm('decide', 'Variant A') } })
}
test('guarded submit requires note and exact typed label; sends wire body and reloads once', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({ phases: [], snapshot: null }))
    .mockResolvedValueOnce(response({ doc: {}, revision: 2 }))
  vi.stubGlobal('fetch', fetcher)
  render(<DecideDialog apiRoute="/api" id="xp1" phase={2} arms={arms} onClose={vi.fn()} />)
  expect(submitButton().disabled).toBe(true)
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  expect(screen.getByRole('button', { name: 'Cancel' })).toBe(document.activeElement)
  openSelect(screen.getByRole('combobox', { name: 'Winning version' }))
  expect(screen.queryByRole('option', { name: 'Holdout' })).toBeNull()
  changeField(screen.getByRole('combobox', { name: 'Winning version' }), { target: { value: 'variantA' } })
  expect(submitButton().disabled).toBe(true)
  changeField(screen.getByLabelText(/^Decision note/), { target: { value: 'We reviewed this.' } })
  changeField(screen.getByLabelText('Confirmation'), { target: { value: 'variant a' } })
  expect(submitButton().disabled).toBe(true)
  changeField(screen.getByLabelText('Confirmation'), { target: { value: ` ${expectedConfirm('decide', 'Variant A')} ` } })
  expect(submitButton().disabled).toBe(false)
  fireEvent.click(submitButton())
  await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1))
  expect(fetcher.mock.calls[0]?.[0]).toBe('/api/xp/experiments/xp1/results?phase=2')
  expect(fetcher.mock.calls[1]?.[0]).toBe('/api/xp/experiments/xp1/decide')
  expect(JSON.parse(fetcher.mock.calls[1]?.[1].body)).toEqual({ phase: 2, winnerArm: 'variantA', note: 'We reviewed this.', confirmation: 'Variant A' })
})

test('Decide can open from setup or the list and uses the frozen arms of the selected round', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({
    phases: [
      { phase: 2, phaseKind: 'test', arms: [{ key: 'control', label: 'Old Original' }, { key: 'variantA', label: 'Old winner' }] },
      { phase: 3, phaseKind: 'test', arms: [{ key: 'variantA', label: 'New label' }] },
    ],
    snapshot: null,
  })).mockResolvedValueOnce(response({ doc: {}, revision: 2 }))
  vi.stubGlobal('fetch', fetcher)
  render(<DecideDialog apiRoute="/api" id={1} name="Registration" phase={2} onClose={vi.fn()} />)
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  openSelect(screen.getByRole('combobox', { name: 'Winning version' }))
  expect(screen.getByRole('option', { name: 'Old winner' })).toBeTruthy()
  expect(screen.queryByRole('option', { name: 'New label' })).toBeNull()
  changeField(screen.getByRole('combobox', { name: 'Winning version' }), { target: { value: 'variantA' } })
  expect(screen.getByText('Everyone will see Old winner.')).toBeTruthy()
  changeField(screen.getByLabelText(/^Decision note/), { target: { value: 'Reviewed.' } })
  changeField(screen.getByLabelText('Confirmation'), { target: { value: 'Old winner' } })
  fireEvent.click(submitButton())
  await waitFor(() => expect(reloadPage).toHaveBeenCalledOnce())
  expect(JSON.parse(fetcher.mock.calls[1]?.[1].body)).toEqual({ phase: 2, winnerArm: 'variantA', note: 'Reviewed.', confirmation: 'Old winner' })
})
test('recommended row 7 prefill is unguarded; refusal message stays open without reload', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({ phases: [], snapshot: T7 }))
    .mockResolvedValueOnce(response({ errors: [{ code: 'future-refusal', message: 'Please review the latest settings.' }] }, 409)))
  render(<DecideDialog apiRoute="/api" id={1} arms={arms} onClose={vi.fn()} />)
  await waitFor(() => expect(submitButton().disabled).toBe(false))
  expect((screen.getByRole('combobox', { name: 'Winning version' }) as HTMLButtonElement).value).toBe(T7.verdict.recommendedArm)
  expect(screen.queryByLabelText('Confirmation')).toBeNull()
  fireEvent.click(submitButton())
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Please review the latest settings.')
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(reloadPage).not.toHaveBeenCalled()
})
test('confirmation-required refetches newest results and re-evaluates the guard without resetting choice', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({ phases: [], snapshot: T7 }))
    .mockResolvedValueOnce(response({ errors: [{ code: 'confirmation-required', message: 'Confirm this choice.' }] }, 422))
    .mockResolvedValueOnce(response({ phases: [], snapshot: T4 }))
  vi.stubGlobal('fetch', fetcher)
  render(<DecideDialog apiRoute="/api" id={1} arms={arms} onClose={vi.fn()} />)
  await waitFor(() => expect(submitButton().disabled).toBe(false))
  fireEvent.click(submitButton())
  await screen.findByLabelText('Confirmation')
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  expect(fetcher.mock.calls.filter(call => call[0].endsWith('/results'))).toHaveLength(2)
  expect((screen.getByRole('combobox', { name: 'Winning version' }) as HTMLButtonElement).value).toBe('variantA')
  expect(submitButton().disabled).toBe(true)
  expect(screen.getByRole('alert').textContent).toBe('Confirm this choice.')
  chooseAndConfirm()
  expect(submitButton().disabled).toBe(false)
  expect(reloadPage).not.toHaveBeenCalled()
})
test('retryable POST refusal offers Retry and reloads only after successful retry', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({ phases: [], snapshot: T7 }))
    .mockResolvedValueOnce(response({ errors: [{ code: 'commit-unverified', message: 'Unverified' }] }, 500))
    .mockResolvedValueOnce(response({ doc: {}, revision: 3 }))
  vi.stubGlobal('fetch', fetcher)
  render(<DecideDialog apiRoute="/api" id={1} arms={arms} onClose={vi.fn()} />)
  await waitFor(() => expect(submitButton().disabled).toBe(false))
  fireEvent.click(submitButton())
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1))
})
test('failed results load can retry; Escape closes and restores trigger focus', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response({ phases: [], snapshot: null }))
  vi.stubGlobal('fetch', fetcher)
  const onClose = vi.fn()
  const trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  const view = render(<DecideDialog apiRoute="/api" id={1} arms={arms} onClose={onClose} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  expect(screen.queryByRole('alert')).toBeNull()
  chooseAndConfirm()
  expect(submitButton().disabled).toBe(false)
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
  view.unmount()
  expect(document.activeElement).toBe(trigger)
  trigger.remove()
})

test('rapid Decide clicks submit once; pending controls and successful submit stay locked', async () => {
  let resolve!: (value: Response) => void
  const pending = new Promise<Response>(done => { resolve = done })
  const fetcher = vi.fn().mockResolvedValueOnce(response({ phases: [], snapshot: null })).mockReturnValue(pending)
  vi.stubGlobal('fetch', fetcher)
  render(<DecideDialog apiRoute="/api" id={1} arms={arms} onClose={vi.fn()} />)
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  chooseAndConfirm()
  const submit = submitButton()
  act(() => { submit.click(); submit.click() })
  expect(fetcher.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(1)
  expect(submit.getAttribute('aria-disabled')).toBe('true')
  expect((screen.getByRole('combobox', { name: 'Winning version' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByLabelText(/^Decision note/) as HTMLTextAreaElement).readOnly).toBe(true)
  expect((screen.getByLabelText('Confirmation') as HTMLInputElement).readOnly).toBe(true)
  expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true')
  resolve(response({ doc: {}, revision: 2 }))
  await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1))
  expect(submit.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(submit)
  expect(fetcher.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(1)
})

test.each([
  { name: 'Original', chosen: 'control', holdout: true, copy: 'Everyone will see Original.' },
  { name: 'variant with holdout', chosen: 'variantA', holdout: true, copy: 'Everyone except the holdout will see Short headline. The holdout keeps seeing Original so we can measure the shipped change.' },
  { name: 'variant without holdout', chosen: 'variantA', holdout: false, copy: 'Everyone will see Short headline.' },
])('$name copy renders with the stored group label', async ({ chosen, holdout, copy }) => {
  const fetcher = vi.fn().mockResolvedValueOnce(response({ phases: [], snapshot: null })).mockResolvedValueOnce(response({ doc: {}, revision: 2 }))
  vi.stubGlobal('fetch', fetcher)
  render(<DecideDialog apiRoute="/api" id={1} arms={[
    { key: 'control', label: ' Original ' }, { key: 'variantA', label: ' Short headline ' },
    ...(holdout ? [{ key: 'holdout' }] : []),
  ]} onClose={vi.fn()} />)
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  openSelect(screen.getByRole('combobox', { name: 'Winning version' }))
  expect(screen.getByRole('option', { name: 'Short headline' })).toBeTruthy()
  changeField(screen.getByRole('combobox', { name: 'Winning version' }), { target: { value: chosen } })
  expect(screen.getByText(copy)).toBeTruthy()
  const phrase = expectedConfirm('decide', chosen === 'control' ? 'Original' : 'Short headline')
  expect(screen.getByText(phrase, { selector: 'strong' })).toBeTruthy()
  changeField(screen.getByLabelText(/^Decision note/), { target: { value: 'Reviewed.' } })
  changeField(screen.getByLabelText('Confirmation'), { target: { value: ` ${phrase} ` } })
  fireEvent.click(submitButton())
  await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1))
  expect(JSON.parse(fetcher.mock.calls[1]?.[1].body)).toEqual({ winnerArm: chosen, note: 'Reviewed.', confirmation: phrase })
})

test.each([
  // The results page's wording of the same stored result (finding 2 of the Dec 24 review).
  { name: 'T1 unavailable', snapshot: T1, chosen: 'variantA', reason: "Results can't be shown: Registrations couldn't be read. Refresh results. If this keeps happening, contact a developer." },
  { name: 'T2 data problem', snapshot: T2, chosen: 'control', reason: "Data problem: visitors aren't being split the way you set. Don't trust these results. Ask a developer to check for caching, a page placed twice, or automated traffic." },
  { name: 'T3 guardrail, different choice', snapshot: T3, chosen: 'variantA', reason: T3.verdict.headline },
  { name: 'T4 collecting', snapshot: T4, chosen: 'variantA', reason: T4.verdict.headline },
  { name: 'no results', snapshot: null, chosen: 'variantA', reason: 'There are no results yet.' },
  { name: 'no recommendation', snapshot: { ...T7, verdict: { ...T7.verdict, recommendedArm: null } }, chosen: 'variantA', reason: "The results don't recommend a version yet." },
  { name: 'different choice', snapshot: T7, chosen: 'control', reason: 'You chose a different version than the results recommend.' },
])('$name reason renders only after a group is chosen', async ({ snapshot, chosen, reason }) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ phases: [], snapshot })))
  render(<DecideDialog apiRoute="/api" id={1} arms={arms} onClose={vi.fn()} />)
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  changeField(screen.getByRole('combobox', { name: 'Winning version' }), { target: { value: '' } })
  expect(screen.queryByText(reason)).toBeNull()
  expect(submitButton().disabled).toBe(true)
  changeField(screen.getByRole('combobox', { name: 'Winning version' }), { target: { value: chosen } })
  expect(screen.getByText(reason)).toBeTruthy()
  expect(submitButton().disabled).toBe(true)
})

test('Escape consumed by the group dropdown leaves the dialog open', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ phases: [], snapshot: null })))
  const onClose = vi.fn()
  render(<DecideDialog apiRoute="/api" id={1} arms={arms} onClose={onClose} />)
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  chooseAndConfirm()
  const group = screen.getByRole('combobox', { name: 'Winning version' })
  group.addEventListener('keydown', event => event.preventDefault(), { once: true })
  fireEvent.keyDown(group, { key: 'Escape' })
  expect(onClose).not.toHaveBeenCalled()
  expect((screen.getByLabelText(/^Decision note/) as HTMLTextAreaElement).value).toBe('We reviewed this.')
  expect((screen.getByLabelText('Confirmation') as HTMLInputElement).value).toBe('Variant A')
  fireEvent.keyDown(group, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
})


test('no recommendation displays an explicit empty selection before choosing Original', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ phases: [], snapshot: null })))
  render(<DecideDialog apiRoute="/api" id={1} arms={arms} onClose={vi.fn()} />)
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  const group = screen.getByRole('combobox', { name: 'Winning version' }) as HTMLButtonElement
  expect(group.value).toBe('')
  expect(group.textContent).toBe('Choose a version')
  changeField(group, { target: { value: 'control' } })
  expect(group.value).toBe('control')
  expect(screen.getByText('Everyone will see Original.')).toBeTruthy()
})

test.each([
  ['a stopped round', '2026-10-30T00:00:00Z', 'Stopped before enough data was collected.'],
  ['a running round', null, 'Collecting data.'],
] as const)('%s gives the same guard reason as the results page', async (_case, endedAt, reason) => {
  const round = { phase: 1, phaseKind: 'test', startedAt: '2026-10-01T00:00:00Z', endedAt, metrics: [],
    arms: [{ key: 'control', label: 'Original form', kind: 'control' }, { key: 'variantA', label: 'Shorter form', kind: 'variant' }] }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ phases: [round], snapshot: T4 })))
  render(<DecideDialog apiRoute="/api" id={1} phase={1} arms={arms} onClose={vi.fn()} />)
  await waitFor(() => expect(screen.queryByText('Loading results…')).toBeNull())
  changeField(screen.getByRole('combobox', { name: 'Winning version' }), { target: { value: 'variantA' } })
  expect(screen.getByText(reason)).toBeTruthy()
}, 5_000) // Measured well under 1 s locally; cap exceeds 3×.

test('with no clear winner the dialog cautions once, before and after a version is chosen', async () => {
  const round = { phase: 1, phaseKind: 'test', startedAt: '2026-10-01T00:00:00Z', endedAt: null,
    metrics: [{ metricId: 'registrations', name: 'Registrations', kind: 'binomial', role: 'primary' }],
    arms: [{ key: 'control', label: 'Original form', kind: 'control' }, { key: 'variantA', label: 'Shorter form', kind: 'variant' }] }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ phases: [round], snapshot: T9 })))
  render(<DecideDialog apiRoute="/api" id={1} phase={1} arms={arms} onClose={vi.fn()} />)
  const caution = 'No clear winner yet. Shorter form is ahead, but this could be chance.'
  expect((await screen.findByText(caution)).closest('.xp-ui-banner--warning')).toBeTruthy()
  changeField(screen.getByRole('combobox', { name: 'Winning version' }), { target: { value: 'variantA' } })
  expect(screen.getAllByText(caution)).toHaveLength(1)
  expect(screen.queryByText("The results don't recommend a version yet.")).toBeNull()
})
test('with no clear winner and no version ahead the dialog says it is a judgment call', async () => {
  const round = { phase: 1, phaseKind: 'test', startedAt: '2026-10-01T00:00:00Z', endedAt: null, metrics: [],
    arms: [{ key: 'control', label: 'Original form', kind: 'control' }, { key: 'variantA', label: 'Shorter form', kind: 'variant' }] }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ phases: [round], snapshot: T9 })))
  render(<DecideDialog apiRoute="/api" id={1} phase={1} arms={arms} onClose={vi.fn()} />)
  expect(await screen.findByText('No clear winner yet, so this is a judgment call.')).toBeTruthy()
})
