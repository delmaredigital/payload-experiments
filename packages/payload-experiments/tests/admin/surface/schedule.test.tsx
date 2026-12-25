// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { statusPill } from '../../../src/admin/status.model.js'
import { groupTests } from '../../../src/admin/surface/home.model.js'
import { QuickTestActions } from '../../../src/puck/editor/QuickTestActions.js'
import { LifecycleDialog } from '../../../src/testSurface/actions/LifecycleAction.js'
import { availableActions } from '../../../src/testSurface/actions/actions.model.js'
import { refusalMessage } from '../../../src/testSurface/copy/common.js'
import { scheduleStatus } from '../../../src/testSurface/format/scheduleStatus.js'
import { ScheduleSection } from '../../../src/testSurface/surface/test/ScheduleSection.js'
import { formatLocalDateTime, parseLocalDateTime } from '../../../src/schedule/activeTime.js'
import { preflight, props } from './readiness/fixtures.js'

const timeZone = 'America/New_York'
const startedAt = '2026-12-18T14:00:00Z'
const windows = [{ days: ['sat', 'sun'] as const, from: '09:00', to: '21:00' }].map(window => ({ ...window, days: [...window.days] }))

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

test('scheduled tests have a distinct chip, group and go-live line', () => {
  const doc = props({ status: 'running', startedAt, schedule: { timeZone, windows } }).test.doc!
  const now = Date.parse('2026-12-17T14:00:00Z')
  expect(statusPill(doc, now)).toMatchObject({ label: 'Scheduled', tone: 'info' })
  expect(groupTests([doc], {}, '', now).find(group => group.key === 'scheduled')?.tests).toEqual([doc])
  expect(scheduleStatus(doc, now).line).toBe('Starts Dec 18, 9:00 AM ET')
  expect(scheduleStatus(doc, Date.parse(startedAt)).line).toBe('Off now · back Sat 9:00 AM ET')
  expect(scheduleStatus(doc, Date.parse('2026-12-19T15:00:00Z')).line).toBe('On now · until 9:00 PM ET')
})

test('paused progress excludes earlier pauses and pause details disappear after Stop or Decide', () => {
  const doc = props({ status: 'paused', startedAt: '2026-12-01T05:00:00Z', pausedAt: '2026-12-12T15:00:00Z',
    pauseReason: 'Awaiting approval' }).test.doc!
  const timing = { pauses: [{ from: '2026-12-03T05:00:00Z', to: '2026-12-06T05:00:00Z' }, { from: doc.pausedAt! }],
    schedule: { timeZone, windows: [] } }
  const now = Date.parse('2026-12-15T17:00:00Z')
  const attribution = { name: 'Morgan Lee', pausedAt: doc.pausedAt! }
  expect(scheduleStatus(doc, now, timing, timeZone, attribution).line).toBe('Paused · Day 9 of 28 · paused by Morgan Lee on Dec 12: Awaiting approval')
  expect(scheduleStatus(doc, now, timing).line).toBe('Paused · Day 9 of 28 · paused on Dec 12: Awaiting approval')
  expect(scheduleStatus({ ...doc, pauseReason: null }, now, timing, timeZone, attribution).line).toBe('Paused · Day 9 of 28 · paused by Morgan Lee on Dec 12')
  expect(scheduleStatus({ ...doc, pauseReason: null }, now, timing).line).toBe('Paused · Day 9 of 28 · paused on Dec 12')
  expect(scheduleStatus(doc, now, timing, timeZone, { ...attribution, pausedAt: '2026-12-03T05:00:00Z' }).line)
    .toBe('Paused · Day 9 of 28 · paused on Dec 12: Awaiting approval')
  expect(groupTests([doc], {}, '', now).find(group => group.key === 'paused')?.tests).toEqual([doc])
  for (const status of ['stopped', 'decided'] as const) expect(scheduleStatus({ ...doc, status }, now, timing, timeZone, attribution).line).toBeUndefined()
})

test('wall-clock dates use the selected zone, reject spring gaps and choose the first repeated hour', () => {
  expect(formatLocalDateTime(startedAt, timeZone)).toBe('2026-12-18T09:00')
  expect(parseLocalDateTime('2026-12-18T09:00', timeZone)).toBe('2026-12-18T14:00:00.000Z')
  expect(parseLocalDateTime('2026-03-08T02:30', timeZone)).toBeNull()
  expect(parseLocalDateTime('2026-11-01T01:30', timeZone)).toBe('2026-11-01T05:30:00.000Z')
})

test('the editor blocks empty days and saves a weekend window and zoned dates together', () => {
  const p = props()
  render(<ScheduleSection {...p} surface={{ ...p.surface, timeZone }} />)
  expect(screen.getByRole<HTMLButtonElement>('combobox', { name: 'Time zone' }).value).toBe(timeZone)
  const start = screen.getByLabelText<HTMLInputElement>('Start date and time (optional)')
  const end = screen.getByLabelText<HTMLInputElement>('End date and time (optional)')
  expect(start.getAttribute('aria-describedby')).toBeNull() // the Time zone field above names the zone once
  expect(start.step).toBe('60')
  expect(end.step).toBe('60')
  fireEvent.change(start, { target: { value: '2026-12-18T09:00' } })
  fireEvent.change(end, { target: { value: '2027-01-02T21:00' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add hours' }))
  const save = screen.getByRole('button', { name: 'Save schedule' })
  fireEvent.click(save)
  expect(screen.getByRole('alert').textContent).toBe('Choose at least one day of the week.')
  expect(p.test.stage).not.toHaveBeenCalled()
  const window = within(screen.getByRole('group', { name: 'Schedule window 1' }))
  fireEvent.click(window.getByRole('button', { name: 'Weekends' }))
  expect(window.getByRole('button', { name: 'Saturday' }).getAttribute('aria-pressed')).toBe('true')
  expect(window.getByRole('button', { name: 'Monday' }).getAttribute('aria-pressed')).toBe('false')
  fireEvent.change(window.getByLabelText('To'), { target: { value: '06:00' } })
  expect(window.getByText('Ends the next morning')).toBeTruthy()
  fireEvent.change(window.getByLabelText('To'), { target: { value: '21:00' } })
  expect(screen.getByText('Runs weekends, 9 AM–9 PM ET, from Dec 18 to Jan 2.')).toBeTruthy()
  fireEvent.click(save)
  expect(p.test.stage).toHaveBeenCalledWith({ schedule: { startAt: '2026-12-18T14:00:00.000Z',
    endAt: '2027-01-03T02:00:00.000Z', timeZone, windows } })
  expect(p.test.commit).toHaveBeenCalledOnce()
})

test('saving recurring hours preserves both saved instants in a repeated wall-clock minute', () => {
  const startAt = '2026-11-01T05:30:43.287Z'
  const endAt = '2026-11-01T06:30:59.999Z'
  const p = props({ schedule: { timeZone, startAt, endAt } })
  render(<ScheduleSection {...p} />)
  expect(screen.getByLabelText<HTMLInputElement>('Start date and time (optional)').value).toBe('2026-11-01T01:30')
  expect(screen.getByLabelText<HTMLInputElement>('End date and time (optional)').value).toBe('2026-11-01T01:30')
  fireEvent.click(screen.getByRole('button', { name: 'Add hours' }))
  fireEvent.click(screen.getByRole('button', { name: 'Weekends' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save schedule' }))
  expect(p.test.stage).toHaveBeenCalledWith({ schedule: { startAt, endAt, timeZone,
    windows: [{ days: ['sat', 'sun'], from: '09:00', to: '17:00' }] } })
  expect(p.test.commit).toHaveBeenCalledOnce()
})

test('Puck changes from Cancel schedule to Pause at go-live while mounted', () => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse(startedAt) - 1000)
  const p = props({ status: 'running', startedAt, schedule: { timeZone } })
  render(<QuickTestActions {...p} />)
  expect(screen.getByRole('button', { name: 'Cancel schedule' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Cancel schedule' })).toBeNull()
})

test.each(['pause', 'resume', 'reschedule', 'cancel-schedule'] as const)('the shared %s dialog sends the current round', async action => {
  const p = props({ status: action === 'resume' ? 'paused' : 'running', phase: 4,
    startedAt: action === 'cancel-schedule' ? '2099-12-18T14:00:00Z' : '2020-12-18T14:00:00Z',
    schedule: { timeZone, windows } })
  const doc = p.test.doc!
  const chosen = availableActions({ ...doc, canManage: true }).find(item => item.id === action)!
  const fetch = vi.fn(async (_url: string, _input: RequestInit) => Response.json({ doc, revision: 3 }))
  vi.stubGlobal('fetch', fetch)
  const onClose = vi.fn()
  render(<LifecycleDialog {...p} action={chosen} onClose={onClose} />)
  let body: Record<string, unknown> = { phase: 4 }
  if (action === 'pause') {
    expect(screen.getByText('Everyone will see the Original until you resume. Results keep counting from where they stopped.')).toBeTruthy()
    const reason = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reason for pausing (optional)' })
    expect(reason.maxLength).toBe(500)
    fireEvent.change(reason, { target: { value: 'a'.repeat(501) } })
    expect(screen.getByText('500 of 500 characters')).toBeTruthy()
    body = { ...body, reason: 'a'.repeat(500) }
  }
  if (action === 'resume') expect(screen.getByText('Visitors in this test will see their version again.')).toBeTruthy()
  if (action === 'reschedule') {
    fireEvent.change(screen.getByLabelText('End date and time (optional)'), { target: { value: '2099-12-18T21:00' } })
    body = { ...body, endAt: '2099-12-19T02:00:00.000Z' }
  }
  fireEvent.click(screen.getByRole('button', { name: chosen.label }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  const [url, input] = fetch.mock.calls[0]!
  expect(url).toBe(`/custom-api/xp/experiments/xp1/${action}`)
  expect(JSON.parse(input.body as string)).toEqual(body)
})

test('confirming a reschedule with an untouched end preserves the saved instant', async () => {
  const endAt = '2099-12-19T02:00:59.999Z'
  const p = props({ status: 'running', phase: 4, startedAt: '2020-12-18T14:00:00Z', schedule: { timeZone, endAt } })
  const doc = p.test.doc!
  const action = availableActions({ ...doc, canManage: true }).find(item => item.id === 'reschedule')!
  const fetch = vi.fn(async (_url: string, _input: RequestInit) => Response.json({ doc, revision: 3 }))
  vi.stubGlobal('fetch', fetch)
  const onClose = vi.fn()
  render(<LifecycleDialog {...p} action={action} onClose={onClose} />)
  const end = screen.getByLabelText<HTMLInputElement>('End date and time (optional)')
  expect(end.value).toBe('2099-12-18T21:00')
  expect(end.step).toBe('60')
  fireEvent.click(screen.getByRole('button', { name: action.label }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toEqual({ phase: 4, endAt })
})

test.each(['page', 'setting', 'traffic group'] as const)('occupancy uses the returned test name and date for a %s', place => {
  expect(refusalMessage('occupied-in-range', 409, 'Generic error', { fallback: 'Try again' },
    { otherTestName: 'Christmas promo', from: startedAt, to: null, place })).toBe(`Christmas promo uses this ${place} from Dec 18.`)
})

test('a late-night reservation displays the date in the other test’s time zone', () => {
  expect(refusalMessage('occupied-in-range', 409, undefined, undefined,
    { otherTestName: 'Christmas promo', from: '2026-12-19T02:00:00Z', place: 'page', timeZone })).toBe('Christmas promo uses this page from Dec 18.')
})

test('a Schedule refusal names the conflicting test even when triggered after a ready check', async () => {
  const p = props({ schedule: { startAt: '2099-12-18T14:00:00Z', timeZone }, phase: 0 }, { preflight: preflight() })
  const action = availableActions({ ...p.test.doc!, canManage: true })[0]!
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ errors: [{ code: 'occupied-in-range',
    detail: { otherTestName: 'Christmas promo', from: startedAt, place: 'page' } }] }, { status: 409 })))
  render(<LifecycleDialog {...p} action={action} onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Christmas promo uses this page from Dec 18.')
})

test('an unset time zone has one hint and leaves the schedule untouched', () => {
  const p = props()
  render(<ScheduleSection {...p} surface={{ ...p.surface, timeZone: undefined }} />)
  expect(screen.getAllByText('Choose a time zone to set dates and recurring hours.')).toHaveLength(1)
  expect(p.test.stage).not.toHaveBeenCalled()
  cleanup()
  render(<ScheduleSection {...props({ schedule: { timeZone, windows: [] } })} />)
  // The chosen zone is in the field itself; the date fields below don't repeat it.
  expect(screen.queryByText(timeZone, { selector: '.xp-ui-help' })).toBeNull()
  expect(screen.queryByText('Choose a time zone to set dates and recurring hours.')).toBeNull()
})
