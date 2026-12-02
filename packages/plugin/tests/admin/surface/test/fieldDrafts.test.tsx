// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { XP_IF_UPDATED_AT_HEADER } from '../../../../src/constants.js'
import { VersionName, type ArmWrites } from '../../../../src/puck/editor/VersionBuilder.js'
import { editorCopy } from '../../../../src/puck/editor/copy.js'
import { TEST_PAGE as C } from '../../../../src/testSurface/copy/testPage.js'
import type { TestDocApi } from '../../../../src/testSurface/surface/contracts.js'
import { pageBlockParts } from '../../../../src/testSurface/surface/pageBlock/parts.js'
import { TestName } from '../../../../src/testSurface/surface/test/fields.js'
import { VersionsSection } from '../../../../src/testSurface/surface/test/VersionsSection.js'
import type { TestDocument } from '../../../../src/testSurface/surface/testDocument.model.js'
import { useTestDocument } from '../../../../src/testSurface/surface/useTestDocument.js'
import { doc, preflight, props } from '../readiness/fixtures.js'

vi.mock('../../../../src/testSurface/surface/readiness/parts.js', () => ({ readinessParts: {
  sectionDone: () => ({ what: false, versions: false, win: false, who: true, length: false, advanced: true }),
} }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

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

function setup({ onMount, beforeRead, beforeSave, loseSaveResponse = false }: {
  onMount?: () => void; beforeRead?: () => Promise<void> | undefined; beforeSave?: () => Promise<void>; loseSaveResponse?: boolean
} = {}) {
  let server: TestDocument = { ...doc, updatedAt: before }
  const writes: Array<{ updatedAt: string | undefined; patch: Partial<TestDocument> }> = []
  const reads = vi.fn()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/preflight')) return reply(preflight())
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
    return reply(server)
  })
  const surface = props().surface
  let testDoc!: TestDocApi
  function Editor() {
    const test = useTestDocument(doc.id, { apiRoute: surface.apiRoute, refetchDocumentOnFocus: true })
    testDoc = test
    const ready = test.doc !== null
    useLayoutEffect(() => { if (ready) onMount?.() }, [ready])
    return ready ? <><TestName surface={surface} test={test} /><VersionsSection surface={surface} test={test} parts={pageBlockParts} /></> : null
  }
  return {
    reads, writes, render: (strict = false) => render(<Editor />, { reactStrictMode: strict }), test: () => testDoc, server: () => server,
    saveElsewhere: (patch: Partial<TestDocument>) => { server = { ...server, ...patch, updatedAt: after } },
  }
}

test.each([false, true])('focus keeps typed text and blur uses the original timestamp (read already in flight: %s)', async inFlight => {
  const read = deferred()
  let refresh = false
  const editor = setup({ beforeRead: () => refresh ? read.promise : undefined })
  await act(async () => { editor.render() })
  editor.saveElsewhere({ name: 'Newer saved name' })
  refresh = true
  if (inFlight) fireEvent.focus(window)
  act(() => input(name(), 'My edit'))
  if (!inFlight) fireEvent.focus(window)
  await act(async () => { read.resolve() })
  expect(editor.reads).toHaveBeenCalledTimes(inFlight ? 2 : 1)
  expect(editor.test().hasUnsaved).toBe(true)
  expect(name().value).toBe('My edit')
  expect(editor.writes).toHaveLength(0)

  await act(async () => { name().blur(); await editor.test().commit() })
  expect(editor.writes).toEqual([{ updatedAt: before, patch: { name: 'My edit' } }])
  expect(editor.server().name).toBe('Newer saved name')
  expect(editor.test().errors._section).toBe(C.staleEdit)
  expect(name().value).toBe('My edit')
  await act(async () => { await editor.test().reload({ discardDrafts: true }) })
  expect(name().value).toBe('Newer saved name')
})

test('Escape discards the draft and resumes a deferred focus refresh', async () => {
  const editor = setup()
  await act(async () => { editor.render() })
  act(() => input(name(), 'My edit'))
  editor.saveElsewhere({ name: 'Newer saved name' })
  fireEvent.focus(window)
  expect(editor.reads).toHaveBeenCalledTimes(1)
  await act(async () => { fireEvent.keyDown(name(), { key: 'Escape' }) })
  expect(editor.test().hasUnsaved).toBe(false)
  expect(editor.reads).toHaveBeenCalledTimes(2)
  expect(name().value).toBe('Newer saved name')
  expect(editor.writes).toHaveLength(0)
})

test('a response with a changed field keeps the unfinished text and prevents blur from saving over it', async () => {
  const editor = setup()
  await act(async () => { editor.render() })
  act(() => input(name(), 'My edit'))
  editor.saveElsewhere({ name: 'Newer saved name' })
  await act(async () => {
    editor.test().acceptTransition?.({ doc: editor.server() })
    await editor.test().reload()
  })
  expect(editor.reads).toHaveBeenCalledTimes(1)
  expect(name().value).toBe('My edit')
  expect(screen.getByRole('alert').textContent).toContain('Newer saved name')
  await act(async () => { name().blur() })
  expect(editor.writes).toHaveLength(0)
  expect(name().value).toBe('My edit')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: C.useSavedValue })) })
  expect(name().value).toBe('Newer saved name')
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
  expect(editor.test().errors._section).toBe(C.staleEdit)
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
  expect(editor.reads).toHaveBeenCalledTimes(1)
  expect(name().value).toBe('My edit')
  expect(editor.test().errors._section).toBe(C.staleEdit)
  await act(async () => { save.resolve(); await queued })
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
  expect(screen.getByRole('alert').textContent).toBe(editorCopy.nameChanged)
  fireEvent.blur(field)
  expect(writes.write).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(field.value).toBe('Newer saved name')
})
