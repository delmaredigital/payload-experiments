import { expect, test } from 'vitest'
import { analysePhase, type AnalysePhaseInput } from '../../src/results/analyse.js'
import { timeHealth } from '../../src/results/health.js'
import { dataQuality } from '../../src/testSurface/results/results.model.js'
import { schedulePopulationCopy, scheduleWindowsCopy } from '../../src/testSurface/copy/schedule.js'
import type { Weekday } from '../../src/schedule/types.js'

const from = new Date('2026-12-01T00:00:00Z')
const to = new Date('2026-12-11T00:00:00Z')
const schedule = { timeZone: 'America/New_York', windows: [{ days: ['sat', 'sun'] as Weekday[], from: '09:00', to: '21:00' }] }

test.each([24, 25, 26])('manual pause health at %s percent of the round', percent => {
  const pausedDays = percent / 10
  const end = new Date(+from + pausedDays * 86_400_000).toISOString()
  const health = timeHealth({ schedule, pauses: [{ from: from.toISOString(), to: end }] }, { from, to })
  expect(health).toContainEqual({ code: 'schedule-population', summary: 'weekends, 9 AM–9 PM ET' })
  expect(health.find(item => item.code === 'paused-share')).toEqual(percent > 25 ? { code: 'paused-share', pausedDays } : undefined)
})

test.each([
  [['mon', 'tue', 'wed', 'thu', 'fri'], 'weekdays'],
  [['sat', 'sun'], 'weekends'],
  [['mon', 'tue', 'wed', 'thu'], 'Mon–Thu'],
  [['fri', 'mon', 'wed'], 'Mon, Wed, Fri'],
] as Array<[Weekday[], string]>)('the frozen schedule describes %j as %s', (days, label) => {
  const summary = scheduleWindowsCopy([{ days, from: '09:30', to: '21:00' }], schedule.timeZone, from)
  expect(schedulePopulationCopy(summary)).toBe(`Results describe visitors on ${label}, 9:30 AM–9 PM ET.`)
})

test('a weekend round uses two active days for power and retains its time diagnostics', () => {
  const units: AnalysePhaseInput['units'] = new Map(Array.from({ length: 800 }, (_, index) => [`unit-${index}`, {
    arm: index < 400 ? 'control' : 'variantA', firstTs: '2026-12-05T15:00:00Z',
  }]))
  const values = new Map([...units.keys()].map((id, index) => [id, index % 5 === 0 ? 1 : 0]))
  const input: AnalysePhaseInput = {
    phase: { experiment: 1, phase: 1, phaseKind: 'test', startedAt: from, schedule,
      pauses: [{ from: from.toISOString(), to: '2026-12-04T00:00:00Z' }],
      arms: [{ key: 'control', label: 'Original', kind: 'control', weight: 50 }, { key: 'variantA', label: 'Variant A', kind: 'variant', weight: 50 }],
      metricDefinitions: [{ metricId: 1, name: 'Signup', kind: 'binomial', role: 'primary', direction: 'increase', attributionWindowHours: 168, minSampleSize: 1 }],
      analysis: { method: 'sequential', cuped: 'off', plannedDurationDays: 7, minExposuresPerArm: 1000 },
    },
    now: to, status: 'running', units, metricData: [{ metricId: 1, values }],
  }
  const scheduled = analysePhase(input)
  const twoDays = analysePhase({ ...input, phase: { ...input.phase, schedule: undefined, pauses: [], startedAt: '2026-12-05T00:00:00Z' }, now: '2026-12-07T00:00:00Z' })
  expect(scheduled.activeDays).toBe(2)
  expect(scheduled.power.daysRemaining).toBeGreaterThan(0)
  expect(scheduled.power).toEqual(twoDays.power)
  expect(dataQuality(scheduled)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'paused-share', message: 'This test was paused for 3 days; results describe the days it ran.' }),
    expect.objectContaining({ id: 'schedule-population', message: 'Results describe visitors on weekends, 9 AM–9 PM ET.' }),
  ]))
})
