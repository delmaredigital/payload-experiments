import { expect, test } from 'vitest'
import { goalSlug, goalUsage, goalUsageRows, visibleGoalUsage } from '../../../src/admin/surface/goals/goals.model.js'
import { TEST_PAGE } from '../../../src/testSurface/copy/testPage.js'

test('usage counts tests once across all roles, preserving API id types', () => {
  const counts = goalUsage([
    { id: 1, name: 'First', metrics: { primary: 7, guardrails: [7, 'uuid'], secondary: [{ id: 7 }] } },
    { id: 2, name: 'Second', metrics: { secondary: [7, '7'] } },
    { id: 'third', name: 'Third', metrics: { guardrails: ['uuid'] } },
    { id: 3, name: 'Unused' },
  ])
  expect([...counts]).toEqual([[7, 2], ['uuid', 2], ['7', 1]])
})
test('short names are derived from names', () => {
  expect(goalSlug('  Gifts & Registrations!  ')).toBe('gifts-registrations')
  expect(goalSlug('Café completed')).toBe('cafe-completed')
})

test('usage rows keep all roles, dedupe readable tests and retain statuses', () => {
  const rows = goalUsageRows([
    { id: 'test/one', name: 'A clearer button', status: 'running', metrics: { primary: { id: 7 }, secondary: [7, 7], guardrails: [7] } },
    { id: 'test/one', name: 'A clearer button', status: 'running', metrics: { primary: 7 } },
    { id: 3, name: 'Other', status: 'stopped', metrics: { primary: '7' } },
  ], 7)
  expect(rows).toEqual([
    { id: 'test/one', name: 'A clearer button', status: 'running', roles: ['Main goal', 'Also tracked', 'Must not get worse'] },
  ])
  expect(goalUsageRows([], 7)).toEqual([])
})
test('usage rows read a running test whose start is still ahead as Scheduled, as the Tests list does', () => {
  const now = Date.parse('2026-12-25T00:00:00Z')
  const rows = goalUsageRows([
    { id: 1, name: 'Later', status: 'running', startedAt: '2026-12-26T00:00:00Z', metrics: { primary: 7 } },
    { id: 2, name: 'Live', status: 'running', startedAt: '2026-12-24T00:00:00Z', metrics: { primary: 7 } },
  ], 7, now)
  expect(rows.map(row => row.status)).toEqual(['scheduled', 'running'])
})
test('usage roles use the shared plain labels', () => {
  const [row] = goalUsageRows([{ id: 1, name: 'First', metrics: { guardrails: [7], secondary: [7] } }], 7)
  expect(row!.roles).toEqual([TEST_PAGE.secondaryShort, TEST_PAGE.guardrailsShort])
  expect(TEST_PAGE.guardrailsShort).toBe('Must not get worse')
  expect(TEST_PAGE.secondaryShort).toBe('Also tracked')
  expect(row!.roles).toEqual(['Also tracked', 'Must not get worse'])
})
test('usage list shows five until expanded', () => {
  const rows = Array.from({ length: 7 }, (_, id) => id)
  expect(visibleGoalUsage(rows, false)).toEqual([0, 1, 2, 3, 4])
  expect(visibleGoalUsage(rows, true)).toEqual(rows)
  expect(visibleGoalUsage([1], false)).toEqual([1])
})
