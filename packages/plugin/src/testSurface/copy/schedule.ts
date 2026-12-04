import type { ScheduleWindow, Weekday } from '../../schedule/types.js'

const weekdays: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export const SCHEDULE_COPY = {
  heading: 'When it runs',
  start: 'Start date and time (optional)',
  end: 'End date and time (optional)',
  savedStart: 'Start date and time',
  savedEnd: 'End date and time',
  timeZone: 'Time zone',
  zoneHelp: 'Dates and times use this time zone. Changing it keeps the clock times you entered.',
  chooseZone: 'Choose a time zone',
  windows: 'Recurring hours',
  windowHelp: 'Add hours to run only on selected days. Leave this empty to run at all hours.',
  window: (index: number) => `Schedule window ${index}`,
  add: 'Add hours',
  remove: (index: number) => `Remove window ${index}`,
  weekdays: 'Weekdays',
  weekends: 'Weekends',
  days: Object.fromEntries(weekdays.map((day, index) => [day, labels[index]!])) as Record<Weekday, string>,
  fullDays: { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' },
  from: 'From',
  to: 'To',
  overnight: 'Ends the next morning',
  save: 'Save schedule',
  discard: 'Discard schedule edits',
  changed: 'The saved schedule changed. Discard your edits to see the latest schedule.',
  invalidTime: 'Choose a date and time that exists in this time zone.',
  invalidHours: 'Enter a start and end time for each window.',
  noZone: 'Choose a time zone to set dates and recurring hours.',
  allHours: 'at all hours',
  noSchedule: 'Runs at all hours once started.',
  starts: (date: string) => `Starts ${date}`,
  off: (date: string) => `Off now · back ${date}`,
  on: (date: string) => `On now · until ${date}`,
  onNow: 'On now',
  offNow: 'Off now',
  ended: (date: string) => `Off now · ended ${date}`,
  paused: (progress: string, date?: string, reason?: string, name?: string) => {
    // One sentence (design §4.1): after a leading "Paused · Day N of M", the detail continues in lowercase.
    const details = name || date ? `${progress ? 'paused' : 'Paused'}${name ? ` by ${name}` : ''}${date ? ` on ${date}` : ''}` : ''
    const note = details ? `${details}${reason ? `: ${reason}` : ''}` : reason
    return [progress || !details ? 'Paused' : '', progress, note].filter(Boolean).join(' · ')
  },
  day: (day: number, planned: number | null) => planned == null ? `Day ${day}` : `Day ${day} of ${planned}`,
} as const

export function scheduleZoneName(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: timeZone === 'UTC' ? 'short' : 'shortGeneric' })
    .formatToParts(at).find(part => part.type === 'timeZoneName')?.value ?? timeZone
}

export function scheduleDate(at: Date, timeZone: string, date: 'day' | 'weekday' | 'time' = 'day', now = at): string {
  const day = date === 'time' ? '' : new Intl.DateTimeFormat('en-US', {
    timeZone, ...(date === 'weekday' ? { weekday: 'short' } as const : {
      month: 'short', day: 'numeric', ...(at.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: 'numeric' }),
    } as const),
  }).format(at)
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(at)
  return `${day ? `${day}${date === 'day' ? ',' : ''} ` : ''}${time} ${scheduleZoneName(timeZone, at)}`
}

export function scheduleSummary({ startAt, endAt, timeZone, windows }: {
  startAt?: string | null; endAt?: string | null; timeZone: string; windows: ScheduleWindow[]
}, now: Date): string {
  const date = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' })
  const start = startAt ? date.format(new Date(startAt)) : ''
  const end = endAt ? date.format(new Date(endAt)) : ''
  if (!start && !end && !windows.length) return SCHEDULE_COPY.noSchedule
  const hours = windows.length ? scheduleWindowsCopy(windows, timeZone, now) : SCHEDULE_COPY.allHours
  return `Runs ${hours}${start && end ? `, from ${start} to ${end}` : start ? `, from ${start}` : end ? `, until ${end}` : ''}.`
}

function daysLabel(days: ReadonlySet<Weekday>): string {
  if (days.size === 7) return 'every day'
  if (days.size === 5 && weekdays.slice(0, 5).every(day => days.has(day))) return 'weekdays'
  if (days.size === 2 && days.has('sat') && days.has('sun')) return 'weekends'
  const groups: string[] = []
  for (let index = 0; index < weekdays.length; index++) {
    if (!days.has(weekdays[index]!)) continue
    let end = index
    while (end + 1 < weekdays.length && days.has(weekdays[end + 1]!)) end++
    groups.push(end === index ? labels[index]! : `${labels[index]}–${labels[end]}`)
    index = end
  }
  return groups.join(', ')
}

function clockLabel(time: string): string {
  const [hour, minutes] = time.split(':')
  return `${Number(hour) % 12 || 12}${minutes === '00' ? '' : `:${minutes}`} ${Number(hour) < 12 ? 'AM' : 'PM'}`
}

export function scheduleWindowsCopy(windows: ScheduleWindow[], timeZone: string, at: Date): string {
  const zone = scheduleZoneName(timeZone, at)
  const groups = new Map<string, Set<Weekday>>()
  for (const { days, from, to } of windows) {
    const label = `${clockLabel(from)}–${clockLabel(to)} ${zone}${to <= from ? ' the next day' : ''}`
    const group = groups.get(label) ?? new Set<Weekday>()
    for (const day of days) group.add(day)
    groups.set(label, group)
  }
  return [...groups].map(([hours, days]) => `${daysLabel(days)}, ${hours}`).join(' and ')
}

export const schedulePopulationCopy = (summary: string) => `Results describe visitors ${summary.startsWith('every day,') ? '' : 'on '}${summary}.`
export const pausedShareCopy = (days: number) => {
  const duration = Math.max(0.1, Math.round(days * 10) / 10)
  return `This test was paused for ${duration.toLocaleString('en-US')} ${duration === 1 ? 'day' : 'days'}; results describe the days it ran.`
}
