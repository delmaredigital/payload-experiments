const formatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
})

/** Shared calendar date for admin copy, chart axes and tooltips. */
export function formatDate(value: unknown): string {
  const date = value instanceof Date ? value : typeof value === 'string' || typeof value === 'number' ? new Date(value) : null
  return date && Number.isFinite(date.valueOf()) ? formatter.format(date) : '—'
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' })

export function relativeTime(value: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / 60_000))
  if (!Number.isFinite(minutes)) return formatDate(value)
  if (minutes === 0) return 'just now'
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour')
  return relative.format(-Math.floor(minutes / 1440), 'day')
}
