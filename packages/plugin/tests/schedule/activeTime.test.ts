import { expect, test } from 'vitest'
import { activeDays, formatLocalDateTime, inactiveIntervals, isActive, isValidTimeZone, nextActiveChange, parseLocalDateTime } from '../../src/schedule/activeTime.js'
import type { ActiveSpec, PauseInterval } from '../../src/schedule/types.js'

const always: ActiveSpec = { tz: 'America/New_York', windows: [] }
const weekends: ActiveSpec = { ...always, windows: [{ days: ['sat', 'sun'], from: '09:00', to: '21:00' }] }
const overnight: ActiveSpec = { ...always, windows: [{ days: ['sat'], from: '22:00', to: '02:00' }] }
const range = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) })

test('weekend windows use the schedule zone', () => {
  expect(isActive(weekends, [], new Date('2026-12-19T15:00:00Z'))).toBe(true)
  expect(isActive(weekends, [], new Date('2026-12-21T15:00:00Z'))).toBe(false)
})

test('overnight windows belong to their start day, including Sunday into Monday', () => {
  expect(isActive(overnight, [], new Date('2026-12-20T06:30:00Z'))).toBe(true)
  expect(isActive(overnight, [], new Date('2026-12-20T07:30:00Z'))).toBe(false)
  const sunday: ActiveSpec = { ...always, windows: [{ days: ['sun'], from: '22:00', to: '02:00' }] }
  expect(isActive(sunday, [], new Date('2026-12-21T06:59:59.999Z'))).toBe(true)
  expect(isActive(sunday, [], new Date('2026-12-21T07:00:00Z'))).toBe(false)
  expect(isActive(sunday, [], new Date('2026-12-20T06:30:00Z'))).toBe(false)
})

test('equal window times run until the same wall time the next day', () => {
  const fullDay: ActiveSpec = { ...always, windows: [{ days: ['sat'], from: '09:00', to: '09:00' }] }
  expect(isActive(fullDay, [], new Date('2026-12-19T14:00:00Z'))).toBe(true)
  expect(isActive(fullDay, [], new Date('2026-12-20T13:59:59.999Z'))).toBe(true)
  expect(isActive(fullDay, [], new Date('2026-12-20T14:00:00Z'))).toBe(false)
})

test('both occurrences of the fall-back hour are inside the overnight window', () => {
  expect(isActive(overnight, [], new Date('2026-11-01T05:30:00Z'))).toBe(true)
  expect(isActive(overnight, [], new Date('2026-11-01T06:30:00Z'))).toBe(true)
  expect(isActive(overnight, [], new Date('2026-11-01T07:30:00Z'))).toBe(false)
  expect(inactiveIntervals(overnight, [], range('2026-11-01T00:00:00Z', '2026-11-01T08:00:00Z'))).toEqual([
    range('2026-11-01T00:00:00Z', '2026-11-01T02:00:00Z'),
    range('2026-11-01T07:00:00Z', '2026-11-01T08:00:00Z'),
  ])
})

test('a window contained in the repeated hour opens twice', () => {
  const repeated: ActiveSpec = { ...always, windows: [{ days: ['sun'], from: '01:15', to: '01:45' }] }
  expect(inactiveIntervals(repeated, [], range('2026-11-01T05:00:00Z', '2026-11-01T07:00:00Z'))).toEqual([
    range('2026-11-01T05:00:00Z', '2026-11-01T05:15:00Z'),
    range('2026-11-01T05:45:00Z', '2026-11-01T06:15:00Z'),
    range('2026-11-01T06:45:00Z', '2026-11-01T07:00:00Z'),
  ])
  expect(nextActiveChange(repeated, new Date('2026-11-01T05:45:00Z'))).toEqual({ at: new Date('2026-11-01T06:15:00Z'), active: true })
})

test('spring-forward windows start at the jump or disappear with the skipped hour', () => {
  const skipped: ActiveSpec = { ...always, windows: [{ days: ['sun'], from: '02:15', to: '02:45' }] }
  const straddling: ActiveSpec = { ...always, windows: [{ days: ['sun'], from: '02:30', to: '03:30' }] }
  const morning = range('2026-03-08T06:00:00Z', '2026-03-08T08:00:00Z')
  expect(inactiveIntervals(skipped, [], morning)).toEqual([morning])
  expect(inactiveIntervals(straddling, [], morning)).toEqual([
    range('2026-03-08T06:00:00Z', '2026-03-08T07:00:00Z'),
    range('2026-03-08T07:30:00Z', '2026-03-08T08:00:00Z'),
  ])
  expect(nextActiveChange(skipped, morning.from)).toEqual({ at: new Date('2026-03-15T06:15:00Z'), active: true })
})

test('outer bounds and pauses are half-open, and an open pause never ends', () => {
  const bounded = { ...always, from: '2026-12-19T15:00:00Z', to: '2026-12-19T20:00:00Z' }
  const pause: PauseInterval = { from: '2026-12-19T16:00:00Z', by: 'manager' }
  expect(isActive(bounded, [], new Date('2026-12-19T14:59:59.999Z'))).toBe(false)
  expect(isActive(bounded, [], new Date(bounded.from))).toBe(true)
  expect(isActive(bounded, [], new Date(bounded.to))).toBe(false)
  expect(isActive(bounded, [pause], new Date(pause.from))).toBe(false)
  expect(isActive(bounded, [pause], new Date('2026-12-19T18:00:00Z'))).toBe(false)
  expect(isActive(bounded, [{ ...pause, to: '2026-12-19T18:00:00Z' }], new Date('2026-12-19T18:00:00Z'))).toBe(true)
})

test('inactive intervals clip bounds, union overlapping windows and merge adjacent pauses', () => {
  const spec: ActiveSpec = { ...always, from: '2026-12-19T15:00:00Z', to: '2026-12-19T19:00:00Z', windows: [
    { days: ['sat'], from: '09:00', to: '12:00' }, { days: ['sat'], from: '11:00', to: '16:00' },
  ] }
  const pauses = [
    { from: '2026-12-19T17:00:00Z', to: '2026-12-19T18:00:00Z', by: 'manager' },
    { from: '2026-12-19T16:00:00Z', to: '2026-12-19T17:00:00Z', by: 'manager' },
  ]
  expect(inactiveIntervals(spec, pauses, range('2026-12-19T13:00:00Z', '2026-12-19T20:00:00Z'))).toEqual([
    range('2026-12-19T13:00:00Z', '2026-12-19T15:00:00Z'),
    range('2026-12-19T16:00:00Z', '2026-12-19T18:00:00Z'),
    range('2026-12-19T19:00:00Z', '2026-12-19T20:00:00Z'),
  ])
})

test('active days count local dates with any unpaused activity', () => {
  const fortnight = range('2026-12-14T05:00:00Z', '2026-12-28T05:00:00Z')
  expect(activeDays(weekends, [], fortnight)).toBe(4)
  expect(activeDays(weekends, [
    { from: '2026-12-19T14:00:00Z', to: '2026-12-20T02:00:00Z', by: 'manager' },
    { from: '2026-12-20T14:00:00Z', to: '2026-12-21T01:59:59.999Z', by: 'manager' },
  ], fortnight)).toBe(3)
  expect(activeDays(overnight, [], range('2026-11-01T02:00:00Z', '2026-11-01T07:00:00Z'))).toBe(2)
})

test('a date skipped by the time zone contributes no active day', () => {
  const samoa: ActiveSpec = { tz: 'Pacific/Apia', windows: [] }
  expect(activeDays(samoa, [], range('2011-12-29T10:00:00Z', '2011-12-31T10:00:00Z'))).toBe(2)
})

test('next change observes the union, distant bounds and the exclusive end', () => {
  const monday = new Date('2026-12-14T17:00:00Z')
  expect(nextActiveChange(weekends, monday)).toEqual({ at: new Date('2026-12-19T14:00:00Z'), active: true })
  const future = { ...weekends, from: '2027-01-01T00:00:00Z', to: '2027-01-02T16:00:00Z' }
  expect(nextActiveChange(future, monday)).toEqual({ at: new Date('2027-01-02T14:00:00Z'), active: true })
  expect(nextActiveChange(future, new Date('2027-01-02T14:00:00Z'))).toEqual({ at: new Date(future.to), active: false })
  expect(nextActiveChange(future, new Date(future.to))).toBeNull()
  expect(nextActiveChange(always, monday)).toBeNull()
})

test('validates named IANA zones', () => {
  expect(isValidTimeZone('America/New_York')).toBe(true)
  expect(isValidTimeZone('UTC')).toBe(true)
  expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false)
  expect(isValidTimeZone('+01:00')).toBe(false)
  expect(isValidTimeZone('')).toBe(false)
})

test('wall-clock input drops sub-minute precision while the parser still accepts it', () => {
  const instant = '2026-12-18T14:00:59.999Z'
  expect(formatLocalDateTime(instant, always.tz)).toBe('2026-12-18T09:00')
  expect(parseLocalDateTime('2026-12-18T09:00:59.999', always.tz)).toBe(instant)
})
