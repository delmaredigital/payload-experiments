import { expect, test } from 'vitest'
import { EDITABLE_BY_STATUS, isEditable } from '../../src/collections/experiments/editability.js'
import type { Status } from '../../src/types/contracts.js'

const fields = ['name', 'hypothesis', 'arms', 'targeting', 'allocation', 'metrics', 'analysis', 'exposurePolicy', 'pageCollection', 'schedule'] as const

test('editability table exactly matches the per-status contract', () => {
  expect(EDITABLE_BY_STATUS).toEqual({
    draft: expect.arrayContaining([...fields, 'flagPoint']), stopped: fields,
    running: ['name', 'hypothesis'], paused: ['name', 'hypothesis'], decided: ['name', 'hypothesis'], archived: [],
  })
  expect(EDITABLE_BY_STATUS.draft).toHaveLength(fields.length + 1)
})

test.each(['draft', 'running', 'paused', 'stopped', 'decided', 'archived'] as const)('schedule editability in %s', (status: Status) => {
  expect(isEditable(status, 'schedule')).toBe(status === 'draft' || status === 'stopped')
})
