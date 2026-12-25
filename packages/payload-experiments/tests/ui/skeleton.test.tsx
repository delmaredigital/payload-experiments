// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { Skeleton, SkeletonBar } from '../../src/ui/Skeleton.js'
import { Breadcrumb } from '../../src/ui/Breadcrumb.js'
afterEach(cleanup)

const css = readFileSync(new NodeURL('../../src/ui/ui.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

test('a skeleton announces its status to screen readers only and hides its bars from them', () => {
  const { container } = render(<Skeleton label="Loading tests…" className="xp-tests-list"><SkeletonBar size="line" width="40%" /></Skeleton>)
  const status = screen.getByRole('status')
  expect(status.textContent).toBe('Loading tests…')
  expect(status.className).toBe('xp-ui-sr-only')
  const visual = container.querySelector('[data-skeleton] > [aria-hidden="true"]')!
  expect(visual.className).toBe('xp-tests-list')
  const bar = visual.querySelector('.xp-ui-skeleton-bar') as HTMLElement
  expect(bar.className).toBe('xp-ui-skeleton-bar xp-ui-skeleton-bar--line')
  expect(bar.getAttribute('aria-hidden')).toBe('true')
  expect(bar.style.width).toBe('40%')
  expect(bar.textContent).toBe('')
})

test('a loading crumb is a bar, not a stand-in name', () => {
  render(<Breadcrumb items={[{ label: 'Tests', href: '/tests' }, { label: '', loading: true }]} />)
  const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
  expect(nav.textContent).toBe('Tests›')
  expect(nav.querySelector('[aria-current]')).toBeNull()
  expect(nav.querySelector('li:last-child > .xp-ui-skeleton-bar--small')).not.toBeNull()
  expect(screen.getByRole('link', { name: 'Tests' }).getAttribute('href')).toBe('/tests')
})

test('skeleton CSS uses tokens, keeps each text bar in its text line box, and moves only without reduced motion', () => {
  const rule = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
    .filter(match => match[1]!.split(',').map(part => part.trim()).includes(selector)).map(match => match[2]).join('\n')
  expect(rule('.xp-ui-skeleton-bar::before')).toContain('background: var(--xp-surface-2)')
  expect(rule('.xp-ui-skeleton')).toContain('position: relative')
  expect(rule('.xp-ui-sr-only')).toContain('clip-path: inset(50%)')
  // Line boxes match the text they stand in for: small 18, row line 20, body 22, title 28, display 32.
  for (const [size, height] of [['small', 18], ['line', 20], ['body', 22], ['title', 28], ['display', 32], ['button', 30], ['field', 36]] as const) {
    expect(rule(`.xp-ui-skeleton-bar--${size}`), size).toContain(`height: ${height}px`)
  }
  const skeletonRules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)].filter(match => match[1]!.includes('skeleton'))
  for (const [, , body] of skeletonRules) expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  // The pulse is declared only inside a no-preference block, so reduced motion shows still bars.
  const animations = [...css.matchAll(/animation:\s*xp-ui-skeleton-pulse/g)]
  expect(animations).toHaveLength(1)
  const motion = css.match(/@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?\})\s*\}/)
  expect(motion?.[1]).toContain('.xp-ui-skeleton-bar::before { animation: xp-ui-skeleton-pulse')
})
