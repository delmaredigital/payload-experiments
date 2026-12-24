import { safeError } from '../../src/log.js'
import type { CollectionAfterChangeHook } from 'payload'
import { afterEach, expect, test, vi } from 'vitest'
import { neverThrow, neverThrowBefore } from '../../src/hooks/hostHook.js'

afterEach(() => vi.restoreAllMocks())

test.each(['throw', 'reject'])('a hook that %ss reports the failure and preserves the save', async mode => {
  const error = new Error('marker unavailable')
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const hook: CollectionAfterChangeHook = mode === 'throw' ? () => { throw error } : async () => { throw error }
  const doc = { id: 1, title: 'Saved' }
  const afterArgs = { doc } as Parameters<CollectionAfterChangeHook>[0]
  const beforeArgs = { data: doc } as unknown as Parameters<ReturnType<typeof neverThrowBefore>>[0]
  expect(await neverThrow('contentChanges', hook)(afterArgs)).toBe(doc)
  const beforeHook = mode === 'throw' ? () => { throw error } : async () => { throw error }
  expect(await neverThrowBefore('contentChanges baseline', beforeHook)(beforeArgs)).toBe(doc)
  expect(report.mock.calls).toEqual([
    ['[payload-experiments] contentChanges failed; the document was saved without it', safeError(error)],
    ['[payload-experiments] contentChanges baseline failed; the document was saved without it', safeError(error)],
  ])
})

test('successful hooks receive the original arguments and preserve their result', async () => {
  const afterArgs = { doc: { id: 1 } } as Parameters<CollectionAfterChangeHook>[0]
  const beforeArgs = { data: { id: 1 } } as unknown as Parameters<ReturnType<typeof neverThrowBefore>>[0]
  const result = { id: 1, marker: true }
  const hook = vi.fn(() => result)
  expect(await neverThrow('test', hook)(afterArgs)).toBe(result)
  expect(await neverThrowBefore('test', hook)(beforeArgs)).toBe(result)
  expect(hook.mock.calls).toEqual([[afterArgs], [beforeArgs]])
})

test('a throwing error getter cannot prevent a host save in either hook', async () => {
  const error = new Error('marker unavailable')
  error.stack = 'Error: marker unavailable'
  Object.defineProperty(error, 'name', { get() { throw new Error('host getter failed') } })
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const doc = { id: 1, title: 'Saved' }
  const afterArgs = { doc } as Parameters<CollectionAfterChangeHook>[0]
  const beforeArgs = { data: doc } as unknown as Parameters<ReturnType<typeof neverThrowBefore>>[0]
  expect(await neverThrowBefore('contentChanges', () => { throw error })(beforeArgs)).toBe(doc)
  expect(await neverThrow('contentChanges', () => { throw error })(afterArgs)).toBe(doc)
  expect(report).toHaveBeenCalledTimes(2)
  expect(report.mock.calls.every(call => JSON.stringify(call[1]) === '{"name":"Error"}')).toBe(true)
})

test('a throwing console reporter cannot prevent a host save in either hook', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => { throw new Error('reporter unavailable') })
  const hook = () => { throw new Error('marker unavailable') }
  const doc = { id: 1, title: 'Saved' }
  const afterArgs = { doc } as Parameters<CollectionAfterChangeHook>[0]
  const beforeArgs = { data: doc } as unknown as Parameters<ReturnType<typeof neverThrowBefore>>[0]
  expect(await neverThrow('contentChanges', hook)(afterArgs)).toBe(doc)
  expect(await neverThrowBefore('contentChanges baseline', hook)(beforeArgs)).toBe(doc)
})
