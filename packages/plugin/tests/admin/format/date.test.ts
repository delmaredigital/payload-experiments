import { expect, test } from 'vitest'
import { createDateFormatter } from '../../../src/testSurface/format/date.js'

const formatNewYorkDate = createDateFormatter('America/New_York')

test.each(['2026-10-25T12:00:00Z', Date.UTC(2026, 9, 25, 12), new Date('2026-10-25T12:00:00Z')])('dates use American month-day-year order: %s', value => {
  expect(formatNewYorkDate(value)).toBe('Oct 25, 2026')
})
test('7:55 PM EST on Dec 3 is still Dec 3 in New York', () => {
  const at = '2026-12-04T00:55:00Z'
  expect(formatNewYorkDate(at)).toBe('Dec 3, 2026')
  expect(createDateFormatter('UTC')(at)).toBe('Dec 4, 2026')
})
test.each(['bad', '', null, undefined, NaN, Infinity, {}, new Date(NaN)])('invalid date returns an em dash: %s', value => {
  expect(formatNewYorkDate(value)).toBe('—')
})
