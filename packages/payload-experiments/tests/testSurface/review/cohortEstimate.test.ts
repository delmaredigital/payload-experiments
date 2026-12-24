import { expect, test } from 'vitest'
import { audienceReview } from '../../../src/testSurface/review/cohortEstimate.js'

test('review uses the smallest known include audience and compares the raw size to the required total', () => {
  const entries = [{ include: true, size: 1240 }, { include: false, size: 1 }, { include: true, size: 399 }]
  expect(audienceReview(entries, 200, 2)).toEqual({
    lines: ['Only about 1,200 people can take part.', 'Only about 400 people can take part.'],
    warning: 'This audience may be too small to reach a reliable answer.',
  })
  expect(audienceReview([{ include: true, size: 400 }], 200, 2).warning).toBeUndefined()
  expect(audienceReview([{ include: true }, { include: false, size: 10 }], 200, 2)).toEqual({ lines: [] })
  expect(audienceReview([{ include: true, size: 0 }], 200, 2).warning).toBeTruthy()
})
