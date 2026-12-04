import type { ScheduleWindow, Weekday } from '../../schedule/types.js'

const weekdays: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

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
  const zone = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: timeZone === 'UTC' ? 'short' : 'shortGeneric' })
    .formatToParts(at).find(part => part.type === 'timeZoneName')?.value ?? timeZone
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
