import { safeError } from '../../src/log.js'
import { afterEach, expect, test, vi } from 'vitest'
import { neverThrowBefore } from '../../src/hooks/hostHook.js'

afterEach(() => vi.restoreAllMocks())

test.each(['throw', 'reject'])('a baseline hook that %ss reports the failure and returns incoming data', async mode => {
  const error = new Error('marker unavailable')
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const hook = mode === 'throw' ? () => { throw error } : async () => { throw error }
  const doc = { id: 1, title: 'Saved' }
  const args = { data: doc } as unknown as Parameters<ReturnType<typeof neverThrowBefore>>[0]
  expect(await neverThrowBefore('contentChanges', hook)(args)).toBe(doc)
  expect(report).toHaveBeenCalledExactlyOnceWith('[payload-experiments] contentChanges failed; the document was saved without it', safeError(error))
})

test('successful hooks receive the original arguments and preserve their result', async () => {
  const args = { data: { id: 1 } } as unknown as Parameters<ReturnType<typeof neverThrowBefore>>[0]
  const result = { id: 1, marker: true }
  const hook = vi.fn(() => result)
  expect(await neverThrowBefore('test', hook)(args)).toBe(result)
  expect(hook).toHaveBeenCalledExactlyOnceWith(args)
})

test('a throwing error getter cannot prevent a host save', async () => {
  const error = new Error('marker unavailable')
  error.stack = 'Error: marker unavailable'
  Object.defineProperty(error, 'name', { get() { throw new Error('host getter failed') } })
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const doc = { id: 1, title: 'Saved' }
  const beforeArgs = { data: doc } as unknown as Parameters<ReturnType<typeof neverThrowBefore>>[0]
  expect(await neverThrowBefore('contentChanges', () => { throw error })(beforeArgs)).toBe(doc)
  expect(report).toHaveBeenCalledExactlyOnceWith(
    '[payload-experiments] contentChanges failed; the document was saved without it', { name: 'Error' },
  )
})
