import { expect, test } from 'vitest'
import { claimRange, rangesOverlap } from '../../src/schedule/ranges.js'
import type { ExperimentSchedule } from '../../src/schedule/types.js'

const date = (day: number) => new Date(Date.UTC(2026, 11, day))

test('ranges that touch at either end do not overlap', () => {
  const first = { from: date(17), to: date(18) }
  const second = { from: date(18), to: date(19) }
  expect(rangesOverlap(first, second)).toBe(false)
  expect(rangesOverlap(second, first)).toBe(false)
})

test('open-ended ranges overlap later ranges in either order', () => {
  const first = { from: date(17), to: null }
  const second = { from: date(18), to: date(19) }
  expect(rangesOverlap(first, second)).toBe(true)
  expect(rangesOverlap(second, first)).toBe(true)
  expect(rangesOverlap(first, { from: date(18), to: null })).toBe(true)
})

test('empty ranges have no occupancy', () => {
  expect(rangesOverlap({ from: date(18), to: date(18) }, { from: date(17), to: null })).toBe(false)
})

test('claim bounds come from the outer schedule or fall back to the round start and no end', () => {
  const startedAt = date(17).toISOString()
  expect(claimRange({ startedAt })).toEqual({ from: date(17), to: null })
  const schedule: ExperimentSchedule = { startAt: date(18).toISOString(), endAt: date(19).toISOString(),
    timeZone: 'UTC', windows: [{ days: ['sat'], from: '09:00', to: '10:00' }] }
  expect(claimRange({ startedAt, schedule })).toEqual({ from: date(18), to: date(19) })
})
