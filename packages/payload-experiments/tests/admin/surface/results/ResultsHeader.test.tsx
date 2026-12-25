// @vitest-environment jsdom
import '../../../_helpers/popover.js'
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ResultsHeader } from '../../../../src/admin/surface/results/ResultsHeader.js'
import { resetPayloadUiMock } from '../../_helpers/payloadUiMock.js'
import { props } from '../readiness/fixtures.js'

vi.mock('@payloadcms/ui', async () => (await import('../../_helpers/payloadUiMock.js')).payloadUiMock())
afterEach(() => { cleanup(); resetPayloadUiMock(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks() })

const header = (document: Parameters<typeof props>[0], test: Parameters<typeof props>[1] = {}) => {
  const p = props(document, test)
  return render(<ResultsHeader {...p} roundActions={{}} editOnPage={null} released={null} children={null} />)
}

test.each([
  ['stopped', 'Stopped', false],
  ['decided', 'Decided', false],
  ['paused', 'Paused', true],
] as const)('the header shows the kind and a %s status as plain text, a badge only when it needs attention', (status, label, badge) => {
  const { container } = header({ status, startedAt: '2026-11-01T12:00:00Z', stoppedAt: '2026-11-03T12:00:00Z', decidedAt: '2026-11-03T12:00:00Z', pausedAt: '2026-11-03T12:00:00Z' } as Parameters<typeof props>[0])
  const line = container.querySelector('.xp-results-status')!
  expect(line).toBeTruthy()
  const chip = line.querySelector('.xp-ui-status')!
  expect(chip.textContent).toBe(label)
  expect(chip.classList.contains('xp-ui-status--paused')).toBe(badge)
  const separator = line.querySelector('.xp-results-status-separator')!
  expect(separator.textContent).toBe('·')
  expect(separator.getAttribute('aria-hidden')).toBe('true')
  expect(line.querySelector('.xp-tests-kind')!.nextElementSibling).toBe(separator)
})

test('the styles keep only Paused and Needs attention as badges in the results header', () => {
  const css = readFileSync(new NodeURL('../../../../src/admin/surface/surface.css', import.meta.url), 'utf8')
  expect(css).toContain('.xp-results-status > .xp-ui-status:not(.xp-ui-status--paused):not(.xp-ui-status--needs-attention)')
  expect(css).toMatch(/\.xp-results-status > \.xp-tests-kind,[^{]*\{[^}]*border: 0;/)
})

test('while a status change is read, the main action and the "…" menu stay in place, disabled', () => {
  const pending = header({ status: 'running', startedAt: '2026-11-01T12:00:00Z' }, { statusReadPending: true })
  const buttons = [...pending.container.querySelectorAll<HTMLButtonElement>('.xp-results-header-actions button')]
  expect(buttons.length).toBeGreaterThan(0)
  expect(buttons.every(button => button.disabled)).toBe(true)
  const pendingNames = buttons.map(button => button.getAttribute('aria-label') ?? button.textContent)
  cleanup()
  const settled = header({ status: 'running', startedAt: '2026-11-01T12:00:00Z' })
  const names = [...settled.container.querySelectorAll<HTMLButtonElement>('.xp-results-header-actions button')].map(button => button.getAttribute('aria-label') ?? button.textContent)
  expect(pendingNames).toEqual(names)
  expect(screen.getByRole('button', { name: /Actions for/ }).hasAttribute('disabled')).toBe(false)
})

test('on narrow screens the "…" menu hangs from the full-width actions row, no wider than it', () => {
  const css = readFileSync(new NodeURL('../../../../src/admin/surface/surface.css', import.meta.url), 'utf8')
  const narrow = css.slice(css.indexOf('@media (max-width: 899px)'))
  expect(narrow).toMatch(/\.xp-results-shell \.xp-tests-shell-actions \{ position: relative; align-self: stretch; \}/)
  expect(narrow).toMatch(/\.xp-results-shell \.xp-results-header-actions \{ position: static; \}/)
  expect(narrow).toMatch(/\.xp-results-header-actions > \.xp-tests-row-menu > \[role="menu"\] \{ inset-inline: 0 auto; width: min\(16rem, 100%\); \}/)
  expect(css).toMatch(/\.xp-results-header-actions > \.xp-tests-row-menu \{ position: static; \}/)
})

test('a running header holds the status line in place until its people count arrives, so the words never shift', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 2, 12).getTime())
  let answer!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { answer = resolve })))
  const p = props({ status: 'running', startedAt: new Date(2026, 10, 1, 12).toISOString() })
  p.surface.canReadResults = true
  const { container } = render(<ResultsHeader {...p} roundActions={{}} editOnPage={null} released={null} children={null} />)
  const subtitle = () => container.querySelector('.xp-tests-shell-subtitle')!
  expect(subtitle().querySelector('p > .xp-ui-skeleton-bar--small')).not.toBeNull()
  expect(subtitle().textContent).not.toContain('Running since')
  await act(async () => answer(new Response(JSON.stringify({ xp1: { exposures: 1200, days: 1, verdict: null } }), { status: 200 })))
  await waitFor(() => expect(subtitle().textContent).toMatch(/^Running since Nov 1, 2026 · 1,200 people so far · about \d+ days to go$/))
  expect(subtitle().querySelector('.xp-ui-skeleton-bar')).toBeNull()
})
test('a running header whose people count cannot be read shows its line without the count', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 2, 12).getTime())
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({}), { status: 403 })))
  const p = props({ status: 'running', startedAt: new Date(2026, 10, 1, 12).toISOString() })
  p.surface.canReadResults = true
  const { container } = render(<ResultsHeader {...p} roundActions={{}} editOnPage={null} released={null} children={null} />)
  await waitFor(() => expect(container.querySelector('.xp-tests-shell-subtitle')!.textContent).toMatch(/^Running since Nov 1, 2026 · about \d+ days to go$/))
  expect(container.querySelector('.xp-tests-shell-subtitle .xp-ui-skeleton-bar')).toBeNull()
})
