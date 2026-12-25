// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { useLayoutEffect, useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { XP_IF_UPDATED_AT_HEADER } from '../../../../src/constants.js'
import { VersionName, type ArmWrites } from '../../../../src/puck/editor/VersionBuilder.js'
import { editorCopy } from '../../../../src/puck/editor/copy.js'
import { ACTIONS_COPY } from '../../../../src/testSurface/copy/actions.js'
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

const visibilityChange = () => fireEvent(document, new Event('visibilitychange'))

function returnToTab() {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  visibilityChange()
  visibility.mockReturnValue('visible')
  visibilityChange()
  visibility.mockRestore()
}

function mockBroadcastChannels() {
  const channels = new Set<TabChannel>()
  class TabChannel extends EventTarget {
    constructor(readonly name: string) { super(); channels.add(this) }
    postMessage(data: unknown) {
      for (const peer of channels) {
        if (peer !== this && peer.name === this.name) setTimeout(() => {
          if (channels.has(peer)) peer.dispatchEvent(new MessageEvent('message', { data }))
        }, 0)
      }
    }
    close() { channels.delete(this) }
  }
  vi.stubGlobal('BroadcastChannel', TabChannel)
  return TabChannel
}

const before = '2026-11-03T10:00:00.000Z'
const after = '2026-11-03T10:01:00.000Z'
const name = () => screen.getByLabelText<HTMLInputElement>(C.name)
const originalShare = () => screen.getByLabelText<HTMLInputElement>('Original: Share (%)')
const variantShare = () => screen.getByLabelText<HTMLInputElement>('Variant A: Share (%)')
const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: C.allocation })
function input(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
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

function setup({ onMount, beforeRead, beforeVersion, beforeSave, afterSave, loseSaveResponse = false, fullPage = false, liveReadiness = false }: {
  onMount?: () => void; beforeRead?: () => Promise<void> | undefined; beforeVersion?: () => Promise<void>; beforeSave?: () => Promise<void>; afterSave?: () => Promise<void>; loseSaveResponse?: boolean; fullPage?: boolean; liveReadiness?: boolean
} = {}) {
  let server: TestDocument = { ...doc, phase: 0, updatedAt: before }
  const writes: Array<{ updatedAt: string | undefined; patch: Partial<TestDocument> }> = []
  const reads = vi.fn()
  const readinessReads = vi.fn()
  let checks = preflight().checks
  const versionReads = vi.fn()
  let versionFailure: number | undefined
  const stop = vi.fn()
  let documentFailure: number | 'offline' | undefined
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/delete-impact')) return reply({ errors: [{ code: 'invalid-status' }] }, 409)
    if (url.endsWith('/click-keys')) return reply({ keys: [] })
    if (url.includes('/xp-metrics')) return reply({ docs: [] })
    if (url.endsWith('/version')) {
      versionReads()
      await beforeVersion?.()
      const { status, phase, updatedAt } = server
      return versionFailure === undefined ? reply({ status, phase, updatedAt }) : reply({}, versionFailure)
    }
    if (url.endsWith('/preflight')) {
      readinessReads()
      const { status, phase, updatedAt } = server
      return reply({ ...preflight(checks), ...(liveReadiness ? { document: { status, phase, updatedAt } } : {}) })
    }
    if (url.endsWith('/stop')) {
      const { phase } = JSON.parse(init?.body as string)
      stop(phase)
      if (phase !== server.phase) return reply({ errors: [{ code: 'round-changed' }] }, 409)
      if (server.status !== 'running') return reply({ errors: [{ code: 'invalid-status' }] }, 409)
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
      if (afterSave) await afterSave()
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
    const test = useTestDocument(doc.id, { apiRoute: surface.apiRoute })
    testDoc = test
    const ready = test.doc !== null
    useLayoutEffect(() => { if (ready) onMount?.() }, [ready])
    return ready ? <>{shown ? <TestName surface={surface} test={test} /> : null}<VersionsSection surface={surface} test={test} parts={pageBlockParts} /></> : null
  }
  return {
    reads, readinessReads, versionReads, writes, stop, failVersion: (status?: number) => { versionFailure = status }, failDocument: (failure?: typeof documentFailure) => { documentFailure = failure }, render: (strict = false) => render(fullPage ? <TestSurface id={doc.id} surface={surface}
      renderFrame={({ test, children }) => { testDoc = test; return children }} /> : <Editor />, { reactStrictMode: strict }),
    toggleField: (visible: boolean) => toggleField(visible), test: () => testDoc, server: () => server,
    setReadinessChecks: (next: typeof checks) => { checks = next },
    saveElsewhere: (patch: Partial<TestDocument>, updatedAt = after) => { server = { ...server, ...patch, updatedAt } },
  }
}

test.each([false, true])('returning to the tab adopts the latest values and keeps a draft (read started first: %s)', async inFlight => {
  const read = deferred()
  let refresh = false
  const editor = setup({ beforeRead: () => refresh ? read.promise : undefined })
  await act(async () => { editor.render() })
  editor.saveElsewhere({ name: 'Newer saved name', hypothesis: 'Newer saved note' })
  refresh = true
  if (inFlight) returnToTab()
  act(() => input(name(), 'My edit'))
  if (!inFlight) returnToTab()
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

test('a locked slider keeps the unsaved percentage visible beside the saved split', async () => {
  const editor = setup()
  await act(async () => { editor.render() })
  act(() => input(slider(), '65'))
  editor.saveElsewhere({ status: 'running', allocation: 40 })
  await act(async () => { returnToTab() })
  expect(slider().disabled).toBe(true)
  expect(screen.getByText('65%')).toBeTruthy()
  expect(screen.getByText(/^40% of visitors/)).toBeTruthy()
})

test('a read while a share is still focused shows the new status and explains the lock', async () => {
  const editor = setup({ fullPage: true })
  await act(async () => { editor.render() })
  act(() => input(originalShare(), '40'))
  editor.saveElsewhere({ status: 'running' })
  await act(async () => { returnToTab() })
  expect(editor.test().doc?.status).toBe('running')
  expect(originalShare().readOnly).toBe(true)
  expect(originalShare().value).toBe('40')
  expect(within(screen.getByRole('article', { name: 'Short headline' })).getByText('50')).toBeTruthy()
  const notice = screen.getByRole('alert')
  expect(notice.textContent).toContain(C.draftNotSaved)
  expect(screen.getAllByText('Versions, audience and length are locked while the test is running. Stop the test to change them.')).toHaveLength(1)
  expect(screen.queryByRole('button', { name: C.keepEdit })).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: C.useSavedValue })) })
  expect(within(screen.getByRole('article', { name: 'Original' })).getByText('50')).toBeTruthy()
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

test('a save in one tab refreshes the other immediately and preserves only its edited field', async () => {
  vi.useFakeTimers()
  mockBroadcastChannels()
  const editor = setup({ fullPage: true, liveReadiness: true })
  let a!: ReturnType<typeof render>
  let b!: ReturnType<typeof render>
  await act(async () => { a = editor.render(); b = editor.render() })
  const tabA = within(a.container)
  const tabB = within(b.container)
  const nameA = tabA.getByLabelText<HTMLInputElement>(C.name)
  const nameB = tabB.getByLabelText<HTMLInputElement>(C.name)
  const notes = tabA.getByLabelText<HTMLTextAreaElement>(C.hypothesis)
  act(() => nameB.dispatchEvent(createEvent.input(nameB, { target: { value: 'My draft' } })))
  act(() => input(nameA, 'Saved elsewhere'))
  await act(async () => { nameA.blur() })
  act(() => input(notes, 'New saved note'))
  await act(async () => { notes.blur() })
  expect(nameB.value).toBe('My draft')
  expect(tabB.queryByRole('alert')).toBeNull()
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(editor.versionReads).not.toHaveBeenCalled()
  expect(tabB.getByLabelText<HTMLTextAreaElement>(C.hypothesis).value).toBe('New saved note')
  expect(nameB.value).toBe('My draft')
  expect(tabB.getByRole('alert').textContent).toContain('Saved elsewhere')
  expect(tabB.getByRole('button', { name: C.keepEdit })).toBeTruthy()
  await act(async () => { fireEvent.click(tabB.getByRole('button', { name: C.useSavedValue })) })
  expect(tabB.queryByRole('alert')).toBeNull()
  expect(nameB.value).toBe('Saved elsewhere')
  expect(editor.writes).toHaveLength(2)
})

test('a Stop in one tab disables the stale confirmation in the other before the first poll', async () => {
  vi.useFakeTimers()
  mockBroadcastChannels()
  const editor = setup({ fullPage: true, liveReadiness: true })
  editor.saveElsewhere({ status: 'running', phase: 1 }, before)
  let a!: ReturnType<typeof render>
  let b!: ReturnType<typeof render>
  await act(async () => { a = editor.render(); b = editor.render() })
  const tabA = within(a.container)
  const tabB = within(b.container)
  fireEvent.click(tabB.getByRole('button', { name: 'Stop' }))
  fireEvent.click(tabA.getByRole('button', { name: 'Stop' }))
  await act(async () => { fireEvent.click(within(tabA.getByRole('dialog')).getByRole('button', { name: 'Stop' })) })
  expect(editor.stop).toHaveBeenCalledExactlyOnceWith(1)
  expect(tabB.getByRole('dialog')).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  const stale = within(tabB.getByRole('dialog'))
  expect(stale.getByRole('alert').textContent).toBe(ACTIONS_COPY.actionChanged)
  expect(stale.getByRole<HTMLButtonElement>('button', { name: 'Stop' }).disabled).toBe(true)
  fireEvent.click(stale.getByRole('button', { name: ACTIONS_COPY.cancel }))
  expect(tabB.queryByRole('button', { name: 'Stop' })).toBeNull()
  expect(tabB.getByRole('button', { name: 'Start a new round' })).toBeTruthy()
  expect(editor.versionReads).not.toHaveBeenCalled()
})

test.each(['visible', 'hidden'] as const)('a scoped broadcast reads the document and readiness once in a %s tab', async visibility => {
  vi.useFakeTimers()
  const Channel = mockBroadcastChannels()
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility)
  visibilityChange()
  for (const [route, id] of [['/other', doc.id], ['/custom-api', 'other']]) {
    const unrelated = new Channel(`xp-test:${JSON.stringify([route, id])}`)
    unrelated.postMessage(null)
    unrelated.close()
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(editor.reads).toHaveBeenCalledTimes(1)
  const scoped = new Channel(`xp-test:${JSON.stringify(['/custom-api', doc.id])}`)
  scoped.postMessage({ name: 'Untrusted name', status: 'archived', phase: 20 })
  scoped.close()
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
  expect(editor.versionReads).not.toHaveBeenCalled()
  expect(name().value).toBe(doc.name)
  expect(editor.test().doc?.status).toBe('draft')
})

test('a visible test adopts a remote status within five seconds and removes the old actions', async () => {
  vi.useFakeTimers()
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  editor.saveElsewhere({ status: 'running', phase: 1, name: 'Saved from another browser' })
  await act(async () => { await vi.advanceTimersByTimeAsync(4_999) })
  expect(editor.reads).toHaveBeenCalledTimes(1)
  expect(editor.readinessReads).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.test().doc?.phase).toBe(1)
  expect(name().value).toBe('Saved from another browser')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(editor.versionReads).toHaveBeenCalledTimes(2)
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
  expect(editor.reads).toHaveBeenCalledTimes(2)
})

test('returning to a test enables Start if its content was published without changing the test document', async () => {
  vi.useFakeTimers()
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const editor = setup({ fullPage: true, liveReadiness: true })
  editor.setReadinessChecks([{ code: 'placement-unpublished', ok: false }])
  await act(async () => { editor.render() })
  const start = screen.getByRole<HTMLButtonElement>('button', { name: 'Start' })
  expect(start.disabled).toBe(true)
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(editor.versionReads).toHaveBeenCalledTimes(1)
  expect(editor.readinessReads).toHaveBeenCalledTimes(1)
  visibility.mockReturnValue('hidden')
  visibilityChange()
  editor.setReadinessChecks([])
  visibility.mockReturnValue('visible')
  await act(async () => { visibilityChange() })
  expect(editor.versionReads).toHaveBeenCalledTimes(2)
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
  expect(editor.reads).toHaveBeenCalledTimes(1)
  expect(start.disabled).toBe(false)
})

test('moving focus into the same-origin canvas and back keeps readiness current', async () => {
  vi.useFakeTimers()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  const start = screen.getByRole<HTMLButtonElement>('button', { name: 'Start' })
  expect(start.disabled).toBe(false)
  name().focus()
  const canvas = document.createElement('iframe')
  document.body.append(canvas)
  try {
    const canvasInput = canvas.contentDocument!.createElement('input')
    canvas.contentDocument!.body.append(canvasInput)
    fireEvent.blur(window)
    canvasInput.focus()
    expect(document.activeElement).toBe(canvas)
    expect(document.hasFocus()).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    name().focus()
    await act(async () => { fireEvent.focus(window) })
    expect(editor.versionReads).not.toHaveBeenCalled()
    expect(editor.readinessReads).toHaveBeenCalledTimes(1)
    expect(start.disabled).toBe(false)
  } finally {
    canvas.remove()
  }
})

test('while visible, only a sustained departure from the window refreshes readiness', async () => {
  vi.useFakeTimers()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  fireEvent.blur(window)
  await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  await act(async () => { fireEvent.focus(window) })
  expect(editor.readinessReads).toHaveBeenCalledTimes(1)
  fireEvent.blur(window)
  await act(async () => { await vi.advanceTimersByTimeAsync(300) })
  focus.mockReturnValue(true)
  await act(async () => { fireEvent.focus(window) })
  expect(editor.versionReads).toHaveBeenCalledTimes(1)
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
})

test.each([false, true])('a bfcache restore rechecks readiness once (also became visible: %s)', async becameVisible => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const editor = setup({ fullPage: true, liveReadiness: true })
  editor.setReadinessChecks([{ code: 'placement-unpublished', ok: false }])
  await act(async () => { editor.render() })
  const start = screen.getByRole<HTMLButtonElement>('button', { name: 'Start' })
  expect(start.disabled).toBe(true)
  fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }))
  if (becameVisible) {
    visibility.mockReturnValue('hidden')
    visibilityChange()
  }
  editor.setReadinessChecks([])
  if (becameVisible) {
    visibility.mockReturnValue('visible')
    await act(async () => { visibilityChange() })
  }
  expect(editor.readinessReads).toHaveBeenCalledTimes(1)
  await act(async () => { fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true })) })
  expect(editor.versionReads).toHaveBeenCalledTimes(1)
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
  expect(start.disabled).toBe(false)
})

test('a hidden test makes no background reads and adopts the document when visible', async () => {
  vi.useFakeTimers()
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  visible.mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  editor.saveElsewhere({ status: 'running', phase: 1, name: 'Saved in the other tab' })
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
  expect(editor.versionReads).not.toHaveBeenCalled()
  expect(editor.reads).toHaveBeenCalledTimes(1)
  expect(editor.readinessReads).toHaveBeenCalledTimes(1)
  visible.mockReturnValue('visible')
  await act(async () => { fireEvent(document, new Event('visibilitychange')) })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
  expect(editor.test().doc?.status).toBe('running')
  expect(name().value).toBe('Saved in the other tab')
})

test('a second tab return catches a save made since the first visibility event', async () => {
  vi.useFakeTimers()
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  const show = async (state: DocumentVisibilityState) => {
    visible.mockReturnValue(state)
    await act(async () => { fireEvent(document, new Event('visibilitychange')) })
  }
  await show('hidden')
  await show('visible')
  await show('hidden')
  editor.saveElsewhere({ name: 'Saved in the other tab' })
  await act(async () => { await vi.advanceTimersByTimeAsync(50) })
  await show('visible')
  expect(name().value).toBe('Saved in the other tab')
})

test.each([
  { phase: 2 }, { updatedAt: after },
])('the version check detects a remote document change with the same status (%j)', async change => {
  vi.useFakeTimers()
  const editor = setup({ liveReadiness: true })
  await act(async () => { editor.render() })
  editor.saveElsewhere(change, change.updatedAt ?? before)
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(editor.test().doc).toMatchObject(change)
})

test('a version check between a local commit and its response lets both queued edits save', async () => {
  vi.useFakeTimers()
  const version = deferred()
  const response = deferred()
  const editor = setup({ fullPage: true, liveReadiness: true, beforeVersion: () => version.promise, afterSave: () => response.promise })
  await act(async () => { editor.render() })
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(editor.versionReads).toHaveBeenCalledTimes(1)
  const hypothesis = 'Two quick edits to this note'
  let saving!: Promise<void>
  await act(async () => {
    editor.test().stage({ hypothesis: 'First edit' })
    void editor.test().commit()
    editor.test().stage({ hypothesis })
    saving = editor.test().commit()
  })
  expect(editor.server().hypothesis).toBe('First edit')
  expect(editor.writes).toHaveLength(1)
  await act(async () => { version.resolve() })
  expect(editor.reads).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(C.staleEdit)).toBeNull()
  await act(async () => { response.resolve(); await saving })
  expect(editor.writes).toEqual([
    { updatedAt: before, patch: { hypothesis: 'First edit' } },
    { updatedAt: after, patch: { hypothesis } },
  ])
  expect(editor.server().hypothesis).toBe(hypothesis)
  expect(editor.test()).toMatchObject({ stale: false, hasUnsaved: false, saving: 'saved' })
  expect(screen.queryByText(C.staleEdit)).toBeNull()
})

test('idle polling stops at ten minutes and scroll resumes with an immediate check', async () => {
  vi.useFakeTimers()
  const editor = setup({ liveReadiness: true })
  await act(async () => { editor.render() })
  await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000) })
  expect(editor.versionReads).toHaveBeenCalledTimes(119)
  expect(editor.readinessReads).toHaveBeenCalledTimes(1)
  editor.saveElsewhere({ name: 'Saved while idle' })
  await act(async () => { await vi.advanceTimersByTimeAsync(50 * 60_000) })
  expect(editor.versionReads).toHaveBeenCalledTimes(119)
  expect(name().value).toBe(doc.name)
  await act(async () => { fireEvent.scroll(document) })
  expect(editor.versionReads).toHaveBeenCalledTimes(120)
  expect(name().value).toBe('Saved while idle')
})

test('a pending version request coalesces returns and backoff keeps retries from overlapping', async () => {
  vi.useFakeTimers()
  const version = deferred()
  const editor = setup({ beforeVersion: () => version.promise })
  await act(async () => { editor.render() })
  editor.failVersion(503)
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  await act(async () => { returnToTab(); await vi.advanceTimersByTimeAsync(5_000) })
  expect(editor.versionReads).toHaveBeenCalledTimes(1)
  await act(async () => { version.resolve() })
  await act(async () => { await vi.advanceTimersByTimeAsync(3_999) })
  expect(editor.versionReads).toHaveBeenCalledTimes(1)
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(editor.versionReads).toHaveBeenCalledTimes(2)
  await act(async () => { await vi.advanceTimersByTimeAsync(7_999) })
  expect(editor.versionReads).toHaveBeenCalledTimes(2)
  editor.failVersion()
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(editor.versionReads).toHaveBeenCalledTimes(3)
  expect(editor.readinessReads).toHaveBeenCalledTimes(2)
})

test.each([500, 429, 'offline'] as const)('background collection failure %s keeps the focused edit and retries with back-off', async failure => {
  vi.useFakeTimers()
  const editor = setup({ fullPage: true, liveReadiness: true })
  await act(async () => { editor.render() })
  const field = name()
  act(() => input(field, 'My unfinished edit'))
  editor.failDocument(failure)
  editor.saveElsewhere({ hypothesis: 'A remote edit' })
  await act(async () => { returnToTab() })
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
  editor.failVersion(status)
  await act(async () => { returnToTab() })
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
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(screen.getByRole('dialog')).toBe(dialog)
  const stop = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Stop' })
  expect(stop.disabled).toBe(true)
  fireEvent.click(stop)
  expect(editor.stop).not.toHaveBeenCalled()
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

test.each([
  { status: 'stopped', phase: 1 },
  { status: 'running', phase: 2 },
] as const)('Stop confirmation still sends its original round after a remote Stop (%j)', async remote => {
  vi.useFakeTimers()
  const editor = setup({ fullPage: true, liveReadiness: true })
  editor.saveElsewhere({ status: 'running', phase: 1 }, before)
  await act(async () => { editor.render() })
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  editor.saveElsewhere(remote)
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stop' })) })
  expect(editor.stop).toHaveBeenCalledExactlyOnceWith(1)
  expect(editor.server()).toMatchObject(remote)
  expect(editor.test().doc).toMatchObject(remote)
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByRole('alert').textContent).toBe(API_MESSAGES.failed)
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Stop' }).disabled).toBe(true)
  fireEvent.click(dialog.getByRole('button', { name: ACTIONS_COPY.cancel }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
