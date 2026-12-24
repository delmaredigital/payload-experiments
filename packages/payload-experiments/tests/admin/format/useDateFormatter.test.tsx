// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

test('hydrates with the server date before showing the viewer’s local date', async () => {
  const DateTimeFormat = Intl.DateTimeFormat
  const dateTimeFormat = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
    return new DateTimeFormat(locales, { timeZone: 'America/New_York', ...options })
  })
  try {
    const { useDateFormatter } = await import('../../../src/testSurface/format/useDateFormatter.js')
    const renderedDates: string[] = []
    function DateLabel() {
      const formatDate = useDateFormatter()
      const date = formatDate('2026-12-04T00:55:00Z')
      renderedDates.push(date)
      return <span>{date}</span>
    }

    const container = document.createElement('div')
    container.innerHTML = renderToString(<DateLabel />)
    expect(container.textContent).toBe('Dec 4, 2026')

    const onRecoverableError = vi.fn()
    const view = render(<DateLabel />, { container, hydrate: true, onRecoverableError })
    try {
      expect(renderedDates.slice(0, 2)).toEqual(['Dec 4, 2026', 'Dec 4, 2026'])
      expect(onRecoverableError).not.toHaveBeenCalled()
      expect(container.textContent).toBe('Dec 3, 2026')
    } finally {
      view.unmount()
    }
  } finally {
    dateTimeFormat.mockRestore()
  }
})
