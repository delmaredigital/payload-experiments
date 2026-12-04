export type DateFormatter = (value: unknown) => string

export function createDateFormatter(timeZone?: string): DateFormatter {
  const formatter = new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', ...(timeZone === undefined ? {} : { timeZone }),
  })
  return value => {
    const date = value instanceof Date ? value : typeof value === 'string' || typeof value === 'number' ? new Date(value) : null
    return date && Number.isFinite(date.valueOf()) ? formatter.format(date) : '—'
  }
}

/** Calendar date in the current environment's time zone. */
export const formatDate = createDateFormatter()

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' })

export function relativeTime(value: string, now = Date.now(), formatFallback = formatDate): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / 60_000))
  if (!Number.isFinite(minutes)) return formatFallback(value)
  if (minutes === 0) return 'just now'
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour')
  return relative.format(-Math.floor(minutes / 1440), 'day')
}
