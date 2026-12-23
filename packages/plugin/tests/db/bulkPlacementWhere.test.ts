import type { Where } from 'payload'
import { expect, test } from 'vitest'
import { bulkPlacementWhere } from '../../src/db/bulkPlacementRemoval.js'
import { cloneWhere, payloadCopiesWhere } from '../_fakes/cloneWhere.js'

test("a bulk query keeps its identity through Payload's own copy, so the guard sees every selected page", () => {
  const plain: Where = { id: { in: [1, 2] } }
  expect(cloneWhere(plain) === plain).toBe(!payloadCopiesWhere)
  const where = bulkPlacementWhere(plain)
  expect(cloneWhere(where)).toBe(where)
})

test('the bulk query holds the same conditions without sharing plain objects with the caller', () => {
  const date = new Date()
  const caller: Where = { and: [{ id: { in: [1, 2] } }, { createdAt: { less_than: date } }] }
  const where = bulkPlacementWhere(caller)
  expect(where).toEqual(caller)
  ;(where.and![0]!.id as { in: number[] }).in.push(3)
  where.and!.push({ title: { equals: 'x' } })
  expect(caller).toEqual({ and: [{ id: { in: [1, 2] } }, { createdAt: { less_than: date } }] })
  expect((where.and![1]!.createdAt as { less_than: Date }).less_than).toBe(date)
})
