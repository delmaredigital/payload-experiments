// @vitest-environment jsdom
import { act, cleanup, createEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { useTestDocument } from '../../../../src/testSurface/surface/useTestDocument.js'
import type { TestDocument } from '../../../../src/testSurface/surface/testDocument.model.js'
import { VersionsSection } from '../../../../src/testSurface/surface/test/VersionsSection.js'
import { pageBlockParts } from '../../../../src/testSurface/surface/pageBlock/parts.js'
import { checkArms } from '../../../../src/collections/experiments/armInvariants.js'
import type { SurfaceProps } from '../../../../src/testSurface/surface/contracts.js'
import { defaultArms } from '../../../../src/testSurface/arms/arms.model.js'

vi.mock('../../../../src/testSurface/surface/readiness/parts.js', () => ({ readinessParts: {
  Banner: () => null, SaveStatus: () => null,
  sectionDone: () => ({ what: false, versions: false, win: false, who: true, length: false, advanced: true }),
} }))
vi.mock('../../../../src/testSurface/surface/setting/parts.js', () => ({ settingParts: { Binding: () => null, VersionContent: () => null } }))
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
const response = (value: unknown, status = 200) => ({ ok: status === 200, status, json: async () => value }) as Response
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done }); return { promise, resolve } }
const document = (id = 'drain'): TestDocument => ({ updatedAt: '2026-11-03T09:00:00.000Z', id, name: 'Before', slug: id, kind: 'block', status: 'draft', unitType: 'visitor', arms: defaultArms('block'), allocation: 100, exposurePolicy: 'render', analysis: { plannedDurationDays: 28 } })
const preflight = { checks: [], placements: [], baseline: null, trafficPerDay: null, estimate: null }

test('reopening waits for every submitted save before reading the document', async () => {
  const first = deferred(); const second = deferred()
  let server = document(); let count = 0
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/preflight')) return response(preflight)
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(init.body as string) as Partial<TestDocument>
      await (++count === 1 ? first.promise : second.promise)
      server = { ...server, ...patch }
      return response({ doc: server })
    }
    return response(server)
  })
  vi.stubGlobal('fetch', fetcher)
  const original = renderHook(() => useTestDocument('drain', { apiRoute: '/api' }))
  await waitFor(() => expect(original.result.current.loadState).toBe('ready'))
  act(() => {
    original.result.current.stage({ name: 'After' }); void original.result.current.commit()
    original.result.current.stage({ hypothesis: 'Also saved' }); void original.result.current.commit()
  })
  await waitFor(() => expect(count).toBe(1))
  original.unmount()
  const readsBefore = fetcher.mock.calls.filter(([, init]) => init?.method === 'GET').length
  const reopened = renderHook(() => useTestDocument('drain', { apiRoute: '/api/' }))
  await act(async () => { await Promise.resolve() })
  expect(reopened.result.current.loadState).toBe('loading')
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(readsBefore)
  await act(async () => { first.resolve() })
  await waitFor(() => expect(count).toBe(2))
  expect(reopened.result.current.doc).toBeNull()
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(readsBefore)
  await act(async () => { second.resolve() })
  await waitFor(() => expect(reopened.result.current.loadState).toBe('ready'))
  expect(reopened.result.current.doc).toMatchObject({ name: 'After', hypothesis: 'Also saved' })
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH').every(([, init]) => !init?.signal)).toBe(true)
})
test('draining waits are isolated by API route and document id, and refused saves release the read', async () => {
  const save = deferred()
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/preflight')) return response(preflight)
    if (init?.method === 'PATCH') { await save.promise; return response({ errors: [{ message: 'Refused' }] }, 400) }
    return response(document())
  })
  vi.stubGlobal('fetch', fetcher)
  const old = renderHook(() => useTestDocument('drain', { apiRoute: '/api' }))
  await waitFor(() => expect(old.result.current.loadState).toBe('ready'))
  act(() => { old.result.current.stage({ name: 'Refused' }); void old.result.current.commit() })
  old.unmount()
  const same = renderHook(() => useTestDocument('drain', { apiRoute: '/api' }))
  const otherRoute = renderHook(() => useTestDocument('drain', { apiRoute: '/other' }))
  const otherId = renderHook(() => useTestDocument('different', { apiRoute: '/api' }))
  await waitFor(() => expect(otherRoute.result.current.loadState).toBe('ready'))
  await waitFor(() => expect(otherId.result.current.loadState).toBe('ready'))
  expect(same.result.current.loadState).toBe('loading')
  await act(async () => { save.resolve() })
  await waitFor(() => expect(same.result.current.loadState).toBe('ready'))
  expect(same.result.current.doc?.name).toBe('Before')
})
test('an unmounted reopening never starts a stale read when the drain completes', async () => {
  const save = deferred()
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/preflight')) return response(preflight)
    if (init?.method === 'PATCH') { await save.promise; return response({ doc: document('cancelled') }) }
    return response(document('cancelled'))
  })
  vi.stubGlobal('fetch', fetcher)
  const old = renderHook(() => useTestDocument('cancelled', { apiRoute: '/api' }))
  await waitFor(() => expect(old.result.current.loadState).toBe('ready'))
  let completed!: Promise<void>
  act(() => { old.result.current.stage({ name: 'New' }); completed = old.result.current.commit() })
  old.unmount()
  const reopened = renderHook(() => useTestDocument('cancelled', { apiRoute: '/api' }))
  reopened.unmount()
  await act(async () => { save.resolve(); await completed })
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(2)
})

test.each([false, true])('custom share blur saves a valid whole group through the real document queue (type before mount effects: %s)', async beforeMountEffects => {
  let server = document('weights')
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/preflight')) return response(preflight)
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(init.body as string) as Partial<TestDocument>
      server = { ...server, ...patch }
      return response({ doc: server })
    }
    return response(server)
  })
  vi.stubGlobal('fetch', fetcher)
  const surface: SurfaceProps = { apiRoute: '/api', adminRoute: '/admin', canManage: true, canReadResults: true,
    isAdmin: false, flagPoints: [], attributeKeys: {}, metricSources: [] }
  const commit = vi.fn((submit: () => Promise<void>) => submit())
  const originalShare = () => screen.getByLabelText<HTMLInputElement>('Original: Share (%)')
  function enterShare() {
    const input = originalShare()
    input.focus()
    input.dispatchEvent(createEvent.input(input, { target: { value: '40' } }))
  }
  function Editor() {
    const test = useTestDocument('weights', { apiRoute: '/api' })
    const ready = test.doc !== null
    // The field is already in the DOM here, and its mount effects are still pending.
    useLayoutEffect(() => {
      if (ready && beforeMountEffects) enterShare()
    }, [ready])
    return ready ? <VersionsSection test={{ ...test, commit: () => commit(test.commit) }} surface={surface} parts={pageBlockParts} /> : null
  }
  await act(async () => { render(<Editor />) })
  if (!beforeMountEffects) act(enterShare)
  const patches = () => fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH')
  expect(originalShare().value).toBe('40')
  expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Original 40%, Variant A 60%')
  expect(commit).not.toHaveBeenCalled()
  expect(patches()).toHaveLength(0)
  await act(async () => {
    originalShare().blur()
    expect(commit).toHaveBeenCalledOnce()
    await commit.mock.results[0]!.value
  })
  expect(patches()).toHaveLength(1)
  expect(checkArms(server.arms, 'block')).toEqual([])
  expect(server.arms.map(arm => arm.weight)).toEqual([40, 60])
  expect(screen.getByLabelText<HTMLInputElement>('Variant A: Share (%)').value).toBe('60')
})

test('a stuck draining save delays reopening for at most 15 seconds', async () => {
  const save = deferred()
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/preflight')) return response(preflight)
    if (init?.method === 'PATCH') { await save.promise; return response({ doc: document('bounded') }) }
    return response(document('bounded'))
  })
  vi.stubGlobal('fetch', fetcher)
  const old = renderHook(() => useTestDocument('bounded', { apiRoute: '/api' }))
  await waitFor(() => expect(old.result.current.loadState).toBe('ready'))
  let completed!: Promise<void>
  act(() => { old.result.current.stage({ name: 'Stuck save' }); completed = old.result.current.commit() })
  await waitFor(() => expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1))
  old.unmount()
  vi.useFakeTimers()
  const reopened = renderHook(() => useTestDocument('bounded', { apiRoute: '/api' }))
  const reads = () => fetcher.mock.calls.filter(([, init]) => init?.method === 'GET').length
  expect(reads()).toBe(2)
  await act(async () => { await vi.advanceTimersByTimeAsync(14_999) })
  expect(reads()).toBe(2)
  expect(reopened.result.current.loadState).toBe('loading')
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(reopened.result.current.loadState).toBe('ready')
  expect(reads()).toBe(4)
  expect(vi.getTimerCount()).toBe(1) // Only the new document watcher remains armed.
  await act(async () => { save.resolve(); await completed })
})
