import { expect, test } from 'vitest'
import { roundProgress } from '../../src/testSurface/format/roundProgress.js'
import { runningCopy } from '../../src/testSurface/copy/readiness.js'
import { scheduledEstimateCopy, weeksHint } from '../../src/testSurface/copy/testPage.js'
import type { ExperimentSchedule } from '../../src/schedule/types.js'

const start = '2026-12-01T00:00:00Z'
const schedule: ExperimentSchedule = { timeZone: 'America/New_York', windows: [{ days: ['sat', 'sun'], from: '09:00', to: '21:00' }] }

test('Day 9 of 28 after twelve active-or-paused dates, with three calendar days paused', () => {
  const pauses = [{ from: '2026-12-03T00:00:00Z', to: '2026-12-06T00:00:00Z' }]
  const active = roundProgress(start, 28, Date.parse('2026-12-12T12:00:00Z'), undefined, { pauses })
  expect(active).toMatchObject({ day: 9, plannedDays: 28, daysToGo: 20 })
  const frozen = roundProgress(start, 28, Date.parse('2026-12-20T12:00:00Z'), undefined,
    { pauses: [...pauses, { from: '2026-12-12T12:00:00Z' }] })
  expect(frozen).toMatchObject({ day: 9, daysToGo: 20, end: null })
})

test('weekend schedules count dates in the schedule zone and phrase estimates in weekends', () => {
  const progress = roundProgress(start, 28, Date.parse('2026-12-14T02:00:00Z'), undefined, { schedule })
  expect(progress).toMatchObject({ day: 4, plannedDays: 28, daysToGo: 25, weekendsToGo: 13 })
  expect(new Date(progress.end!).toISOString()).toBe('2027-03-07T05:00:00.000Z')
  expect(weeksHint(28, 2, true)).toBe('About 14 weekends')
  expect(scheduledEstimateCopy(6, true, schedule.windows, schedule.timeZone, new Date(start)))
    .toBe('Runs weekends, 9 AM–9 PM ET. About 6 weekends to reach a reliable answer.')
  expect(runningCopy(null, null, progress.daysToGo, progress.weekendsToGo)).toContain('about 13 weekends to go')
})

test('active-day countdown reaches 1 and then 0 across the final active date', () => {
  const phase = { schedule }
  const last = roundProgress(start, 2, Date.parse('2026-12-06T18:00:00Z'), undefined, phase)
  expect(last).toMatchObject({ day: 2, daysToGo: 1 })
  expect(runningCopy(null, null, last.daysToGo)).toContain('last planned day')
  const past = roundProgress(start, 2, Date.parse('2026-12-07T18:00:00Z'), undefined, phase)
  expect(past).toMatchObject({ day: 2, daysToGo: 0 })
  expect(runningCopy(null, null, past.daysToGo)).toContain('past the planned end')
})
