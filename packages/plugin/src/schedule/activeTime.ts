import type { ActiveSpec, PauseInterval, ScheduleWindow, Weekday } from './types.js'

type DateRange = { from: Date; to: Date }
type Span = { from: number; to: number }

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const WEEK = 7 * DAY
const OFFSET_PROBE = 6 * 60 * MINUTE
const WEEKDAYS: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const formatters = new Map<string, Intl.DateTimeFormat>()

export function isValidTimeZone(tz: string): boolean {
  if (typeof tz !== 'string' || !tz || /^[+-]/.test(tz)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

function formatterFor(tz: string): Intl.DateTimeFormat {
  let formatter = formatters.get(tz)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    })
    formatters.set(tz, formatter)
  }
  return formatter
}

// Express the local clock as a UTC timestamp to get the offset at this instant.
function offsetAt(formatter: Intl.DateTimeFormat, time: number): number {
  const parts = Object.fromEntries(formatter.formatToParts(time).map(({ type, value }) => [type, Number(value)]))
  const local = new Date(0)
  local.setUTCFullYear(parts.year!, parts.month! - 1, parts.day!)
  local.setUTCHours(parts.hour!, parts.minute!, parts.second!, 0)
  return local.getTime() - Math.floor(time / 1_000) * 1_000
}

function clockTime(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return (hours! * 60 + minutes!) * MINUTE
}

function windowTimes(window: ScheduleWindow): Span {
  const from = clockTime(window.from)
  const to = clockTime(window.to)
  return { from, to: to <= from ? to + DAY : to }
}

const startOfDay = (time: number) => Math.floor(time / DAY) * DAY
const weekday = (day: number) => WEEKDAYS[new Date(day).getUTCDay()]!
const datesToSpan = (range: DateRange): Span => ({ from: range.from.getTime(), to: range.to.getTime() })
const parseSpan = ({ from, to }: { from?: string; to?: string }): Span => ({
  from: from === undefined ? -Infinity : Date.parse(from),
  to: to === undefined ? Infinity : Date.parse(to),
})
const contains = ({ from, to }: Span, time: number) => from <= time && time < to
const intersect = (a: Span, b: Span): Span => ({ from: Math.max(a.from, b.from), to: Math.min(a.to, b.to) })

export function isActive(spec: ActiveSpec, pauses: PauseInterval[], now: Date): boolean {
  const time = now.getTime()
  if (!contains(parseSpan(spec), time) || pauses.some(pause => contains(parseSpan(pause), time))) return false
  if (!spec.windows.length) return true

  const local = time + offsetAt(formatterFor(spec.tz), time)
  const today = startOfDay(local)
  const yesterday = today - DAY
  return spec.windows.some(window => {
    const span = windowTimes(window)
    return (window.days.includes(weekday(today)) && contains(span, local - today)) ||
      (window.days.includes(weekday(yesterday)) && contains(span, local - yesterday))
  })
}

// Between offset transitions, every wall-clock edge has one UTC equivalent.
// Splitting at the transitions covers both copies of a repeated time and skips gaps.
function* offsetSpans(formatter: Intl.DateTimeFormat, span: Span): Generator<Span & { offset: number }> {
  if (span.from >= span.to) return
  let from = span.from
  let before = from
  let offset = offsetAt(formatter, from)
  while (before < span.to - 1) {
    let after = Math.min(before + OFFSET_PROBE, span.to - 1)
    const nextOffset = offsetAt(formatter, after)
    if (nextOffset === offset) {
      before = after
      continue
    }
    // Probe the actual transition to millisecond precision, including non-hour shifts.
    while (after - before > 1) {
      const middle = before + Math.floor((after - before) / 2)
      if (offsetAt(formatter, middle) === offset) before = middle
      else after = middle
    }
    yield { from, to: after, offset }
    from = before = after
    offset = nextOffset
  }
  yield { from, to: span.to, offset }
}

function windowSpans(windows: ScheduleWindow[], span: Span, offset: number): Span[] {
  const localStart = startOfDay(span.from + offset)
  const intervals: Span[] = []
  for (let day = localStart - DAY; day < span.to + offset; day += DAY) {
    const startDay = weekday(day)
    for (const window of windows) {
      if (!window.days.includes(startDay)) continue
      const { from, to } = windowTimes(window)
      const interval = intersect(span, { from: day + from - offset, to: day + to - offset })
      if (interval.from < interval.to) intervals.push(interval)
    }
  }
  return intervals
}

function merge(spans: Span[]): Span[] {
  const merged: Span[] = []
  for (const span of spans.sort((a, b) => a.from - b.from)) {
    if (!(span.from < span.to)) continue
    const last = merged.at(-1)
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to)
    else merged.push({ ...span })
  }
  return merged
}

function complement(spans: Span[], range: Span): Span[] {
  const gaps: Span[] = []
  let from = range.from
  for (const span of spans) {
    if (from < span.from) gaps.push({ from, to: span.from })
    from = span.to
  }
  if (from < range.to) gaps.push({ from, to: range.to })
  return gaps
}

function scheduledSpans(spec: ActiveSpec, span: Span): Span[] {
  if (!(span.from < span.to)) return []
  if (!spec.windows.length) return [span]
  const intervals: Span[] = []
  for (const segment of offsetSpans(formatterFor(spec.tz), span)) {
    for (const interval of windowSpans(spec.windows, segment, segment.offset)) intervals.push(interval)
  }
  return merge(intervals)
}

function inactiveSpans(spec: ActiveSpec, pauses: PauseInterval[], range: Span): Span[] {
  const scheduled = scheduledSpans(spec, intersect(range, parseSpan(spec)))
  return merge([...complement(scheduled, range), ...pauses.map(pause => intersect(range, parseSpan(pause)))])
}

export function inactiveIntervals(spec: ActiveSpec, pauses: PauseInterval[], range: DateRange): DateRange[] {
  return inactiveSpans(spec, pauses, datesToSpan(range)).map(({ from, to }) => ({ from: new Date(from), to: new Date(to) }))
}

export function activeDays(spec: ActiveSpec, pauses: PauseInterval[], range: DateRange): number {
  const span = datesToSpan(range)
  const active = complement(inactiveSpans(spec, pauses, span), span)
  const days: Span[] = []
  const formatter = formatterFor(spec.tz)
  for (const interval of active) {
    for (const { from, to, offset } of offsetSpans(formatter, interval)) {
      days.push({ from: startOfDay(from + offset), to: startOfDay(to - 1 + offset) + DAY })
    }
  }
  return merge(days).reduce((count, { from, to }) => count + (to - from) / DAY, 0)
}

export function nextActiveChange(spec: ActiveSpec, now: Date): { at: Date; active: boolean } | null {
  const time = now.getTime()
  const bounds = parseSpan(spec)
  const start = Math.max(time, bounds.from)
  if (!(start < bounds.to)) return null

  // Check one week in wall time. A constant schedule stays constant across DST.
  const week = { from: 0, to: WEEK }
  const pattern = merge(windowSpans(spec.windows, week, 0))
  if (!spec.windows.length || (pattern[0]?.from === week.from && pattern[0].to === week.to)) {
    if (start > time) return { at: new Date(start), active: true }
    return Number.isFinite(bounds.to) ? { at: new Date(bounds.to), active: false } : null
  }
  if (!pattern.length) return null

  const active = isActive(spec, [], now)
  // Search in weekly chunks so a skipped window can advance to its next occurrence.
  for (let from = start; from < bounds.to;) {
    const to = Math.min(from + WEEK, bounds.to)
    const [first] = scheduledSpans(spec, { from, to })
    if (!active && first) return { at: new Date(first.from), active: true }
    if (active) {
      if (first?.from !== from) return { at: new Date(from), active: false }
      if (first.to < to || to === bounds.to) return { at: new Date(first.to), active: false }
    }
    from = to
  }
  return null
}
