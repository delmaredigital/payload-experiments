// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DecideDialog } from '../../../src/testSurface/actions/DecideDialog.js'
import { ReadinessBar } from '../../../src/testSurface/surface/test/ReadinessBar.js'
import type { ResultsResponse } from '../../../src/types/endpoints.js'
import { changeField } from '../../_helpers/select.js'
import { fixture, phaseFor } from '../results/fixtures.js'
import { props } from './readiness/fixtures.js'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

test.each(['no snapshot', 'zero exposures', 'exposures'] as const)('Decide with %s uses the round data already on the results screen', async evidence => {
  const snapshot = fixture('T7')
  const phase = phaseFor(snapshot)
  if (evidence === 'zero exposures') {
    snapshot.exposures.total = 0
    snapshot.verdict.recommendedArm = null
  }
  const results: ResultsResponse = { phases: [phase], snapshot: evidence === 'no snapshot' ? null : snapshot }
  const fetcher = vi.fn(async () => Response.json({ doc: { status: 'decided' } }))
  const success = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(<DecideDialog id={1} phase={phase.phase} arms={phase.arms} results={results} apiRoute="/api" onClose={vi.fn()} onSuccess={success} />)
  const dialog = within(screen.getByRole('dialog'))
  const noEvidence = evidence !== 'exposures'
  expect(Boolean(dialog.queryByText("No one has taken part yet, so there's nothing to compare. Deciding now picks a version without evidence."))).toBe(noEvidence)
  const version = dialog.getByRole('combobox', { name: 'Winning version' })
  expect(dialog.getByRole('textbox', { name: 'Decision note (optional)' })).toBeTruthy()
  if (noEvidence) {
    expect(version.textContent).toBe('Choose a version')
    const choice = phase.arms.find(arm => arm.key === 'variantA')!
    changeField(version, { target: { value: choice.key } })
    changeField(dialog.getByRole('textbox', { name: 'Decision note (required for this choice)' }), { target: { value: 'Owner decision' } })
    changeField(dialog.getByRole('textbox', { name: 'Confirmation' }), { target: { value: choice.label } })
  }
  expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: noEvidence ? 'Decide anyway' : 'Decide' }))
  await waitFor(() => expect(success).toHaveBeenCalledOnce())
  expect(fetcher).toHaveBeenCalledOnce()
  expect(fetcher).toHaveBeenCalledWith('/api/xp/experiments/1/decide', expect.objectContaining({ method: 'POST' }))
})

test('the readiness bar is inert behind the Stop dialog and regains focus on close', () => {
  const p = props({ status: 'running', arms: [
    { key: 'control', kind: 'control', label: 'Control', weight: 50, slot: 'control' },
    { key: 'variantA', kind: 'variant', label: 'Short headline', weight: 50, slot: 'variantA' },
  ] })
  render(<ReadinessBar {...p} onHeightChange={vi.fn()} />)
  const bar = screen.getByRole('region', { name: 'Readiness' })
  const stop = within(bar).getByRole('button', { name: 'Stop' })
  fireEvent.click(stop)
  const dialog = screen.getByRole('dialog')
  expect(bar.hasAttribute('inert')).toBe(true)
  expect(bar.contains(dialog)).toBe(false)
  expect(within(dialog).getByText(/Visitors will go back to Control\./)).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(bar.hasAttribute('inert')).toBe(false)
  expect(document.activeElement).toBe(stop)
})

test.each([
  { docs: [], message: 'There are no goals yet.' },
  { docs: [{ id: 1, name: 'Main' }, { id: 2, name: 'Also tracked' }, { id: 3, name: 'Must not get worse' }], message: 'Every goal is already on this test.' },
])('Add a goal links back through goal creation when $message', async ({ docs, message }) => {
  const p = props({ id: 'test-1', status: 'running' })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ docs })))
  render(<ReadinessBar {...p} surface={{ ...p.surface, adminRoute: '/cms' }} onHeightChange={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Add a goal' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Add a goal' }))
  expect(await dialog.findByText(message)).toBeTruthy()
  expect(dialog.getByRole('link', { name: 'Create a goal' }).getAttribute('href')).toBe('/cms/experiments/goals/new?return=test-1')
  expect(dialog.queryByRole('combobox')).toBeNull()
})
