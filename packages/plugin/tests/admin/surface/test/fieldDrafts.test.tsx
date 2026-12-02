// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { useLayoutEffect, useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { XP_IF_UPDATED_AT_HEADER } from '../../../../src/constants.js'
import { VersionName, type ArmWrites } from '../../../../src/puck/editor/VersionBuilder.js'
import { editorCopy } from '../../../../src/puck/editor/copy.js'
import { READINESS_REFRESH_MS } from '../../../../src/testSurface/readPreflight.js'
import { API_MESSAGES } from '../../../../src/testSurface/copy/common.js'
import { TEST_PAGE as C } from '../../../../src/testSurface/copy/testPage.js'
import type { TestDocApi } from '../../../../src/testSurface/surface/contracts.js'
import { pageBlockParts } from '../../../../src/testSurface/surface/pageBlock/parts.js'
import { TestSurface } from '../../../../src/testSurface/surface/test/TestSurface.js'
import { TestName } from '../../../../src/testSurface/surface/test/fields.js'
import { VersionsSection } from '../../../../src/testSurface/surface/test/VersionsSection.js'
import type { TestDocument } from '../../../../src/testSurface/surface/testDocument.model.js'
import { useTestDocument } from '../../../../src/testSurface/surface/useTestDocument.js'
import { doc, preflight, props } from '../readiness/fixtures.js'

vi.mock('../../../../src/testSurface/surface/readiness/parts.js', () => ({ readinessParts: {
  sectionDone: () => ({ what: false, versions: false, win: false, who: true, length: false, advanced: true }),
} }))
const { showModal, close } = HTMLDialogElement.prototype
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => {
  cleanup()
  HTMLDialogElement.prototype.showModal = showModal
  HTMLDialogElement.prototype.close = close
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const before = '2026-11-03T10:00:00.000Z'
const after = '2026-11-03T10:01:00.000Z'
const name = () => screen.getByLabelText<HTMLInputElement>(C.name)
const originalShare = () => screen.getByLabelText<HTMLInputElement>('Original: Share (%)')
const variantShare = () => screen.getByLabelText<HTMLInputElement>('Variant A: Share (%)')
const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: C.allocation })
function input(element: HTMLInputElement, value: string) {
  element.focus()
  element.dispatchEvent(createEvent.input(element, { target: { value } }))
}
function reply(body: unknown, status = 200) {
  return { ok: status === 200, status, json: async () => structuredClone(body) } as Response
}
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

function setup({ onMount, beforeRead, beforeSave, loseSaveResponse = false, fullPage = false, liveReadiness = false }: {
  onMount?: () => void; beforeRead?: () => Promise<void> | undefined; beforeSave?: () => Promise<void>; loseSaveResponse?: boolean; fullPage?: boolean; liveReadiness?: boolean
} = {}) {
  let server: TestDocument = { ...doc, updatedAt: before }
  const writes: Array<{ updatedAt: string | undefined; patch: Partial<TestDocument> }> = []
  const reads = vi.fn()
  const readinessReads = vi.fn()
  const stop = vi.fn()
  let documentFailure: number | 'offline' | undefined
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/delete-impact')) return reply({ errors: [{ code: 'invalid-status' }] }, 409)
    if (url.endsWith('/click-keys')) return reply({ keys: [] })
    if (url.includes('/xp-metrics')) return reply({ docs: [] })
    if (url.endsWith('/preflight')) {
      readinessReads()
      const { status, phase, updatedAt } = server
      return reply({ ...preflight(), ...(liveReadiness ? { document: { status, phase, updatedAt } } : {}) })
    }
    if (url.endsWith('/stop')) {
      stop()
      server = { ...server, status: 'stopped', updatedAt: '2026-11-03T10:03:00.000Z' }
      return reply({ doc: server, revision: 3 })
    }
    if (init?.method === 'PATCH') {
      const updatedAt = (init.headers as Record<string, string>)[XP_IF_UPDATED_AT_HEADER]
      const patch = JSON.parse(init.body as string) as Partial<TestDocument>
      writes.push({ updatedAt, patch })
      if (beforeSave) await beforeSave()
      if (updatedAt !== server.updatedAt) return reply({ errors: [{ code: 'stale-edit' }] }, 409)
      server = { ...server, ...patch, updatedAt: after }
      if (loseSaveResponse) return reply(undefined)
      return reply({ doc: server })
    }
    reads()
    await beforeRead?.()
    if (documentFailure === 'offline') throw new Error('offline')
    return documentFailure === undefined ? reply(server) : reply({}, documentFailure)
  })
  const surface = props().surface
  let testDoc!: TestDocApi
  let toggleField!: (visible: boolean) => void
  function Editor() {
    const [shown, setShown] = useState(true)
    toggleField = setShown
    const test = useTestDocument(doc.id, { apiRoute: surface.apiRoute, refetchDocumentOnFocus: true })
    testDoc = test
    const ready = test.doc !== null
    useLayoutEffect(() => { if (ready) onMount?.() }, [ready])
    return ready ? <>{shown ? <TestName surface={surface} test={test} /> : null}<VersionsSection surface={surface} test={test} parts={pageBlockParts} /></> : null
  }
  return {
    reads, readinessReads, writes, stop, failDocument: (failure?: typeof documentFailure) => { documentFailure = failure }, render: (strict = false) => render(fullPage ? <TestSurface id={doc.id} surface={surface}
      renderFrame={({ test, children }) => { testDoc = test; return children }} /> : <Editor />, { reactStrictMode: strict }),
    toggleField: (visible: boolean) => toggleField(visible), test: () => testDoc, server: () => server,
    saveElsewhere: (patch: Partial<TestDocument>, updatedAt = after) => { server = { ...server, ...patch, updatedAt } },
  }
}

test.each([false, true])('focus adopts the latest values and keeps a draft without refreshing on blur (read started first: %s)', async inFlight => {
  const read = deferred()
  let refresh = false
  const editor = setup({ beforeRead: () => refresh ? read.promise : undefined })
  await act(async () => { editor.render() })
  editor.saveElsewhere({ name: 'Newer saved name', hypothesis: 'Newer saved note' })
  refresh = true
  if (inFlight) fireEvent.focus(window)
  act(() => input(name(), 'My edit'))
  if (!inFlight) fireEvent.focus(window)
  await act(async () => { read.resolve() })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.test().hasUnsaved).toBe(true)
  expect(editor.test().doc?.hypothesis).toBe('Newer saved note')
  expect(name().value).toBe('My edit')
  expect(document.activeElement).toBe(name())
  expect(screen.getByRole('alert').textContent).toContain(C.conflictChoice)

  fireEvent.keyDown(name(), { key: 'Enter' })
  fireEvent.blur(name())
  expect(editor.writes).toHaveLength(0)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: C.keepEdit })) })
  expect(editor.writes).toEqual([{ updatedAt: after, patch: { name: 'My edit' } }])
  expect(editor.server().name).toBe('My edit')
  expect(editor.test().hasUnsaved).toBe(false)
})

test('saving my edit still refuses a newer change made after the choice', async () => {
  const saving = deferred()
  const editor = setup({ beforeSave: () => saving.promise })
  await act(async () => { editor.render() })
  act(() => input(name(), 'My edit'))
  editor.saveElsewhere({ name: 'Name from the first save' })
  await act(async () => { await editor.test().reload() })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: C.keepEdit })) })
  expect(editor.writes).toEqual([{ updatedAt: after, patch: { name: 'My edit' } }])
  editor.saveElsewhere({ name: 'Name from the second save' }, '2026-11-03T10:02:00.000Z')
  await act(async () => { saving.resolve(); await editor.test().commit() })
  expect(editor.server().name).toBe('Name from the second save')
  expect(name().value).toBe('My edit')
  expect(screen.getByRole('alert').textContent).toContain('Name from the second save')
})

test('reload reads even with an open field, and Use saved value clears only that draft', async () => {
  const editor = setup()
  await act(async () => { editor.render() })
  act(() => input(name(), 'My edit'))
  editor.saveElsewhere({ name: 'Newer saved name' })
  await act(async () => { await editor.test().reload() })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(name().value).toBe('My edit')
  expect(screen.getByRole('alert').textContent).toContain('Newer saved name')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: C.useSavedValue })) })
  expect(name().value).toBe('Newer saved name')
  expect(editor.test().hasUnsaved).toBe(false)
  expect(editor.writes).toHaveLength(0)
})

test('a typed name survives section unmount and remount with its original base', async () => {
  const editor = setup()
  await act(async () => { editor.render() })
  act(() => input(name(), 'My edit'))
  act(() => editor.toggleField(false))
  expect(editor.test().detachedDrafts).toEqual([C.name])
  expect(editor.test().hasUnsaved).toBe(true)
  editor.saveElsewhere({ name: 'Newer saved name' })
  await act(async () => { await editor.test().reload() })
  act(() => editor.toggleField(true))
  expect(name().value).toBe('My edit')
  expect(editor.test().detachedDrafts).toEqual([])
  expect(screen.getByRole('alert').textContent).toContain('Newer saved name')
  expect(editor.writes).toHaveLength(0)
})

test('a 409 while saving a name shows Running and removes Delete, keeping the edit', async () => {
  const saving = deferred()
  const editor = setup({ fullPage: true, beforeSave: () => saving.promise })
  await act(async () => { editor.render() })
  expect(screen.getByRole('button', { name: 'Delete test' })).toBeTruthy()
  act(() => input(name(), 'My edit'))
  editor.saveElsewhere({ status: 'running', name: 'Newer saved name', hypothesis: 'Newer saved note' })
  await act(async () => { name().blur() })
  expect(editor.writes).toEqual([{ updatedAt: before, patch: { name: 'My edit' } }])
  expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy()
  await act(async () => { saving.resolve(); await editor.test().commit() })
  expect(editor.test().doc?.status).toBe('running')
  expect(editor.test().doc?.hypothesis).toBe('Newer saved note')
  expect(screen.queryByRole('button', { name: 'Delete test' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
  const stopButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Stop' })
  expect(stopButton.disabled).toBe(false)
  fireEvent.click(stopButton)
  const confirm = within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name: 'Stop' })
  expect(confirm.disabled).toBe(false)
  await act(async () => { fireEvent.click(confirm) })
  expect(editor.stop).toHaveBeenCalledTimes(1)
  expect(editor.test().doc?.status).toBe('stopped')
  expect(name().value).toBe('My edit')
  expect(editor.server().name).toBe('Newer saved name')
})

test('a read while a share is still focused shows the new status and explains the lock', async () => {
  const editor = setup()
  await act(async () => { editor.render() })
  act(() => input(originalShare(), '40'))
  editor.saveElsewhere({ status: 'running' })
  await act(async () => { fireEvent.focus(window) })
  expect(editor.test().doc?.status).toBe('running')
  expect(originalShare().readOnly).toBe(true)
  expect(originalShare().value).toBe('40')
  expect(variantShare().value).toBe('50')
  const notice = screen.getByRole('alert')
  expect(notice.textContent).toContain('Locked while the test is running')
  expect(screen.queryByRole('button', { name: C.keepEdit })).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: C.useSavedValue })) })
  expect(originalShare().value).toBe('50')
  expect(editor.test().hasUnsaved).toBe(false)
})
test('recovering a save with no response document cannot rebase an already queued field over a newer save', async () => {
  const read = deferred()
  let recovering = false
  const editor = setup({ beforeRead: () => recovering ? read.promise : undefined, loseSaveResponse: true })
  await act(async () => { editor.render() })
  recovering = true
  let saving!: Promise<void>
  await act(async () => {
    editor.test().stage({ hypothesis: 'First edit' })
    saving = editor.test().commit()
  })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  act(() => input(name(), 'My edit'))
  let queued!: Promise<void>
  act(() => { name().blur(); queued = editor.test().commit() })
  editor.saveElsewhere({ name: 'Newer saved name' })
  await act(async () => { read.resolve(); await saving; await queued })
  expect(editor.writes).toHaveLength(1)
  expect(editor.server().name).toBe('Newer saved name')
  expect(screen.getByRole('alert').textContent).toContain(C.conflictChoice)
  expect(name().value).toBe('My edit')
})

test('a successful action cannot reload away an edit submitted while the action was pending', async () => {
  const save = deferred()
  const editor = setup({ beforeSave: () => save.promise })
  await act(async () => { editor.render() })
  act(() => input(name(), 'My edit'))
  let queued!: Promise<void>
  await act(async () => { name().blur(); queued = editor.test().commit() })
  expect(editor.writes).toHaveLength(1)
  editor.saveElsewhere({ status: 'running', name: 'Newer saved name' })
  await act(async () => {
    editor.test().acceptTransition?.({ doc: editor.server() })
    await editor.test().reload()
  })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.test().doc?.status).toBe('running')
  expect(name().value).toBe('My edit')
  await act(async () => { save.resolve(); await queued })
  expect(screen.getByRole('alert').textContent).toContain(C.conflictChoice)
  expect(name().value).toBe('My edit')
  expect(editor.server().name).toBe('Newer saved name')
})

test('an unrelated save keeps the draft share, chart and partner share until blur', async () => {
  const save = deferred()
  const editor = setup({ beforeSave: () => save.promise })
  await act(async () => { editor.render() })
  const storedArms = editor.test().doc!.arms
  let saving!: Promise<void>
  act(() => { editor.test().stage({ hypothesis: 'An unrelated edit' }); saving = editor.test().commit() })
  act(() => input(originalShare(), '40'))
  const expectPreview = () => {
    expect(originalShare().value).toBe('40')
    expect(variantShare().value).toBe('60')
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Original 40%, Short headline 60%')
  }
  expectPreview()
  await act(async () => { save.resolve(); await saving })
  expect(editor.test().doc!.arms).not.toBe(storedArms)
  expect(editor.test().doc!.arms).toEqual(storedArms)
  expectPreview()
  expect(editor.writes).toHaveLength(1)
  await act(async () => { originalShare().blur(); await editor.test().commit() })
  expect(editor.writes).toHaveLength(2)
  expect(editor.writes[1]?.updatedAt).toBe(after)
  expect(editor.server().arms.map(arm => arm.weight)).toEqual([40, 60])
})

test('a slider edit before mount effects survives and commits once on release', async () => {
  const editor = setup({ onMount: () => input(slider(), '65') })
  await act(async () => { editor.render(true) })
  expect(slider().value).toBe('65')
  expect(editor.test().hasUnsaved).toBe(true)
  expect(editor.writes).toHaveLength(0)
  await act(async () => { fireEvent.pointerUp(slider()); await editor.test().commit() })
  await act(async () => { slider().blur() })
  expect(editor.writes).toEqual([{ updatedAt: before, patch: { allocation: 65 } }])
  expect(slider().value).toBe('65')
})

test('a canvas version name typed before mount effects survives a later saved name change', () => {
  const arm = doc.arms[1]!
  const writes = { write: vi.fn(), busy: false } as unknown as ArmWrites
  function Editor({ label }: { label: string }) {
    useLayoutEffect(() => { input(screen.getByRole('textbox'), 'My edit') }, [])
    return <VersionName arm={{ ...arm, label }} writes={writes} editable />
  }
  const view = render(<Editor label={arm.label} />)
  const field = screen.getByRole<HTMLInputElement>('textbox')
  expect(field.value).toBe('My edit')
  view.rerender(<Editor label="Newer saved name" />)
  expect(field.value).toBe('My edit')
  expect(screen.getByRole('alert').textContent).toContain(editorCopy.nameChanged)
  fireEvent.blur(field)
  expect(writes.write).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: C.useSavedValue }))
  expect(field.value).toBe('Newer saved name')
})

test('one visible readiness tick adopts a remote status and removes the old actions', async () => {
  vi.useFakeTimers()
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  editor.saveElsewhere({ status: 'running', phase: 1 })
  await act(async () => { await vi.advanceTimersByTimeAsync(READINESS_REFRESH_MS - 1) })
  expect(editor.reads).toHaveBeenCalledTimes(1)
  expect(editor.readinessReads).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.test().doc?.phase).toBe(1)
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(READINESS_REFRESH_MS) })
  expect(editor.readinessReads).toHaveBeenCalledTimes(3)
  expect(editor.reads).toHaveBeenCalledTimes(2)
})

test('a hidden test makes no background reads and adopts the document when visible', async () => {
  vi.useFakeTimers()
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  visible.mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  fireEvent.focus(window)
  editor.saveElsewhere({ status: 'running', phase: 1 })
  await act(async () => { await vi.advanceTimersByTimeAsync(2 * READINESS_REFRESH_MS) })
  expect(editor.reads).toHaveBeenCalledTimes(1)
  expect(editor.readinessReads).toHaveBeenCalledTimes(1)
  visible.mockReturnValue('visible')
  await act(async () => { fireEvent(document, new Event('visibilitychange')) })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.test().doc?.status).toBe('running')
})

test.each([
  { phase: 2 }, { updatedAt: after },
])('readiness detects a remote document change with the same status (%j)', async change => {
  vi.useFakeTimers()
  const editor = setup({ liveReadiness: true })
  await act(async () => { editor.render() })
  editor.saveElsewhere(change, change.updatedAt ?? before)
  await act(async () => { await vi.advanceTimersByTimeAsync(READINESS_REFRESH_MS) })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.test().doc).toMatchObject(change)
})

test.each([500, 429, 'offline'] as const)('background collection failure %s keeps the focused edit and retries with back-off', async failure => {
  vi.useFakeTimers()
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  const field = name()
  act(() => input(field, 'My unfinished edit'))
  editor.failDocument(failure)
  await act(async () => { fireEvent.focus(window) })
  expect(name()).toBe(field)
  expect(document.activeElement).toBe(field)
  expect(name().value).toBe('My unfinished edit')
  expect(screen.queryByText(C.error)).toBeNull()
  expect(editor.reads).toHaveBeenCalledTimes(2)
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
  expect(editor.reads).toHaveBeenCalledTimes(3)
  editor.failDocument()
  editor.saveElsewhere({ status: 'running', name: 'Saved elsewhere' })
  await act(async () => { await vi.advanceTimersByTimeAsync(7_999) })
  expect(editor.reads).toHaveBeenCalledTimes(3)
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(editor.reads).toHaveBeenCalledTimes(4)
  expect(editor.test().doc?.status).toBe('running')
  expect(name().value).toBe('My unfinished edit')
  expect(editor.writes).toHaveLength(0)
})

test.each([
  [401, 'forbidden', API_MESSAGES.unauthenticated],
  [403, 'forbidden', C.forbidden],
  [404, 'missing', C.missing],
] as const)('a collection %s replaces the view but leaves a draft to copy or discard', async (status, state, message) => {
  const editor = setup({ fullPage: true })
  await act(async () => { editor.render() })
  act(() => input(name(), 'My unfinished edit'))
  editor.failDocument(status)
  await act(async () => { fireEvent.focus(window) })
  expect(editor.test().loadState).toBe(state)
  expect(screen.getByText(message)).toBeTruthy()
  expect(screen.getByText('My unfinished edit')).toBeTruthy()
  expect(screen.getByRole('button', { name: C.discardEdit })).toBeTruthy()
  expect(screen.queryByLabelText(C.name)).toBeNull()
})

test('a refused staged value cannot replace the saved value of a newly locked field', async () => {
  const editor = setup()
  await act(async () => { editor.render() })
  act(() => { editor.test().stage({ allocation: 70 }) })
  editor.saveElsewhere({ status: 'running', allocation: 40 })
  await act(async () => { await editor.test().reload() })
  expect(editor.test()).toMatchObject({ stale: true, doc: { status: 'running', allocation: 40 } })
  expect(editor.writes).toHaveLength(0)
  await act(async () => { await editor.test().reload({ discardDrafts: true }) })
  expect(editor.test()).toMatchObject({ stale: false, hasUnsaved: false, doc: { status: 'running', allocation: 40 } })
})

test('a known status change blocks stale actions during a failed read without closing the dialog', async () => {
  vi.useFakeTimers()
  const editor = setup({ fullPage: true, liveReadiness: true })
  editor.saveElsewhere({ status: 'running', phase: 1 }, before)
  await act(async () => { editor.render() })
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  const dialog = screen.getByRole('dialog')
  editor.saveElsewhere({ status: 'stopped' })
  editor.failDocument(500)
  await act(async () => { await vi.advanceTimersByTimeAsync(READINESS_REFRESH_MS) })
  expect(screen.getByRole('dialog')).toBe(dialog)
  expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Stop' }).disabled).toBe(true)
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1)
  expect(screen.queryByText(/Running since/)).toBeNull()
  expect(editor.test().loadState).toBe('ready')
  editor.failDocument()
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
  expect(editor.test().doc?.status).toBe('stopped')
  expect(screen.getByRole('dialog')).toBe(dialog)
  expect(within(dialog).getByRole('alert').textContent).toBe('This test changed. Close this dialog to see the current actions.')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: 'Archive' })).toBeTruthy()
})
