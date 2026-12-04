// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { CopyRoute } from '../../../../src/testSurface/surface/pagePicker/CopyRoute.js'
import type { TestDocument } from '../../../../src/testSurface/surface/testDocument.model.js'
import { props } from '../readiness/fixtures.js'

const collection = { slug: 'pages', label: 'Pages', contentChecks: false, copyUrl: '/tree', copyLabel: 'Open Page Tree' }
const starting = props({ kind: 'page', updatedAt: '2026-12-02T10:00:00.000Z', arms: [
  { key: 'control', kind: 'control', label: 'Original', pageTarget: '/', weight: 50 },
  { key: 'variantA', kind: 'variant', label: 'Variant A', weight: 50 },
] })
const plan = { title: 'Home', path: '/home-variant-a-2', phase: 0, updatedAt: starting.test.doc!.updatedAt!, originalId: 10,
  originalUpdatedAt: '2026-12-02T09:00:00.000Z' }

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function View({ enabled = true, controlLabel = 'Original' }: { enabled?: boolean; controlLabel?: string }) {
  const [doc, setDoc] = useState(() => ({ ...starting.test.doc!,
    arms: starting.test.doc!.arms.map(arm => arm.kind === 'control' ? { ...arm, label: controlLabel } : arm) }))
  return <CopyRoute collection={{ ...collection, ...(enabled ? { copyEnabled: true } : {}) }} arm={doc.arms[1]!} test={{ ...starting.test, doc,
    acceptTransition: result => setDoc((result as { doc: TestDocument }).doc) }} surface={starting.surface}><input aria-label="Page picker" /></CopyRoute>
}

function server(error?: { code: string; message: string; status?: number }) {
  const fetcher = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === 'GET') return Response.json(plan)
    return error ? Response.json({ errors: [{ code: error.code, message: error.message }] }, { status: error.status ?? 422 })
      : Response.json({ copy: { id: 12, title: plan.title, path: plan.path, editorUrl: '/puck/12' },
        doc: { ...starting.test.doc!, arms: [starting.test.doc!.arms[0], { ...starting.test.doc!.arms[1], pageTarget: plan.path }] } })
  })
  vi.stubGlobal('fetch', fetcher)
  return { posts: () => fetcher.mock.calls.filter(([, request]) => request?.method === 'POST') }
}

test('a collection without copy enabled shows only the picker and numbered manual steps', () => {
  render(<View enabled={false} />)
  expect(screen.queryByRole('button', { name: 'Make Variant A from the Original' })).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Page picker' })).toBeTruthy()
  expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(7)
})

test('copy instructions and the confirmation use the saved control label', async () => {
  server()
  const view = render(<View enabled={false} controlLabel="Control" />)
  expect(screen.getByText('Choose Duplicate for Control.')).toBeTruthy()
  expect(screen.getByText("Keep Control's title unless you're testing a new title.")).toBeTruthy()
  expect(view.container.textContent).not.toContain('Original')
  view.rerender(<View controlLabel="Control" />)
  fireEvent.click(screen.getByRole('button', { name: 'Make Variant A from Control' }))
  const dialog = screen.getByRole('dialog')
  await within(dialog).findByText(plan.path)
  expect(within(dialog).getByText(/Visitors at Control's address/)).toBeTruthy()
  expect(dialog.textContent).not.toContain('Original')
})

async function open() {
  fireEvent.click(screen.getByRole('button', { name: 'Make Variant A from the Original' }))
  const dialog = screen.getByRole('dialog')
  await within(dialog).findByText(plan.path)
  return within(dialog)
}

test('opening and canceling confirmation never send a create request', async () => {
  const api = server()
  render(<View />)
  const dialog = await open()
  expect(dialog.getByText(plan.title)).toBeTruthy()
  expect(dialog.getByText(/stays private as a draft/)).toBeTruthy()
  expect(dialog.getByText(/later in Pages/)).toBeTruthy()
  expect(api.posts()).toHaveLength(0)
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.posts()).toHaveLength(0)
  expect(screen.getByRole('textbox', { name: 'Page picker' })).toBeTruthy()
})

test('double-clicking confirm makes one draft request for the displayed address and shows the editor link', async () => {
  const api = server()
  render(<View />)
  const dialog = await open()
  const button = dialog.getByRole('button', { name: 'Make the copy' })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(api.posts()).toHaveLength(1)
  expect(JSON.parse(api.posts()[0]![1]!.body as string)).toMatchObject({ ...plan, arm: 'variantA' })
  expect((await screen.findByRole('link', { name: 'Open draft copy' })).getAttribute('href')).toBe('/puck/12')
  expect(screen.getByText('The test can start once this copy is published.')).toBeTruthy()
  expect(screen.getByText('Publishing the copy also makes it reachable at its own address until the test starts.')).toBeTruthy()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test('a refused copy shows the reason, numbered instructions and the shared picker', async () => {
  const message = 'The copy needs an available address.'
  server({ code: 'copy-unavailable', message })
  render(<View />)
  const dialog = await open()
  fireEvent.click(dialog.getByRole('button', { name: 'Make the copy' }))
  expect(await dialog.findByRole('alert')).toHaveProperty('textContent', message)
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  const reason = await screen.findByText(message)
  const steps = reason.nextElementSibling!
  expect(steps.tagName).toBe('OL')
  expect(within(steps as HTMLElement).getAllByRole('listitem')).toHaveLength(7)
  expect(steps.firstElementChild?.querySelector('a')?.getAttribute('href')).toBe('/tree')
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Open Page Tree' }))
  expect(screen.getByRole('textbox', { name: 'Page picker' })).toBeTruthy()
})

test('a manager without create access sees who to ask and the picker', async () => {
  const message = "Someone else needs to make the copy because your account can't create pages here."
  server({ code: 'copy-no-access', message })
  render(<View />)
  const dialog = await open()
  fireEvent.click(dialog.getByRole('button', { name: 'Make the copy' }))
  expect(await dialog.findByRole('alert')).toHaveProperty('textContent', message)
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('status')).toHaveProperty('textContent', message)
  expect(screen.getByText('Ask someone with permission to make a copy of the Original.')).toBeTruthy()
  expect(screen.getByText('Then choose the copy below.')).toBeTruthy()
  expect(screen.getByRole('textbox', { name: 'Page picker' })).toBeTruthy()
  expect(screen.queryByRole('list')).toBeNull()
  expect(screen.queryByRole('link', { name: 'Open Page Tree' })).toBeNull()
})

test('a committed orphan stays visible without reoffering automatic copying', async () => {
  const message = 'Something went wrong while copying, but a page was made: Home (/home-variant-a-2). Choose it in the page list, or delete it in Pages.'
  server({ code: 'copy-orphaned', message, status: 500 })
  render(<View />)
  const originalPicker = screen.getByRole('textbox', { name: 'Page picker' })
  const dialog = await open()
  fireEvent.click(dialog.getByRole('button', { name: 'Make the copy' }))
  expect(await dialog.findByRole('alert')).toHaveProperty('textContent', message)
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('status')).toHaveProperty('textContent', message)
  expect(screen.getByRole('textbox', { name: 'Page picker' })).not.toBe(originalPicker)
  expect(screen.queryByRole('button', { name: 'Make Variant A from the Original' })).toBeNull()
})
