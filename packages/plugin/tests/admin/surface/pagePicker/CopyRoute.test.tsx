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

function View() {
  const [doc, setDoc] = useState(starting.test.doc!)
  return <CopyRoute collection={collection} arm={doc.arms[1]!} test={{ ...starting.test, doc,
    acceptTransition: result => setDoc((result as { doc: TestDocument }).doc) }} surface={starting.surface}><input aria-label="Page picker" /></CopyRoute>
}

function server(refuse = false) {
  const fetcher = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === 'GET') return Response.json(plan)
    return refuse ? Response.json({ errors: [{ code: 'copy-unavailable', message: "Your account can't create this page." }] }, { status: 422 })
      : Response.json({ copy: { id: 12, title: plan.title, path: plan.path, editorUrl: '/puck/12' },
        doc: { ...starting.test.doc!, arms: [starting.test.doc!.arms[0], { ...starting.test.doc!.arms[1], pageTarget: plan.path }] } })
  })
  vi.stubGlobal('fetch', fetcher)
  return { posts: () => fetcher.mock.calls.filter(([, request]) => request?.method === 'POST') }
}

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
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test('a refused copy shows the reason, numbered instructions and the shared picker', async () => {
  server(true)
  render(<View />)
  const dialog = await open()
  fireEvent.click(dialog.getByRole('button', { name: 'Make the copy' }))
  expect(await dialog.findByRole('alert')).toHaveProperty('textContent', "Your account can't create this page.")
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  const reason = await screen.findByText("Your account can't create this page.")
  const steps = reason.nextElementSibling!
  expect(steps.tagName).toBe('OL')
  expect(within(steps as HTMLElement).getAllByRole('listitem')).toHaveLength(7)
  expect(steps.firstElementChild?.querySelector('a')?.getAttribute('href')).toBe('/tree')
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Open Page Tree' }))
  expect(screen.getByRole('textbox', { name: 'Page picker' })).toBeTruthy()
})
