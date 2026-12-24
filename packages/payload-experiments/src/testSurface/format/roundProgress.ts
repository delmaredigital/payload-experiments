import { activeDayDate, activeWeek } from '../../schedule/activeTime.js'
import { DAY_MS, hasRoundTiming, roundActiveSpec, roundDays } from '../../schedule/roundTime.js'
import type { RoundTiming } from '../../schedule/types.js'

export function roundProgress(startedAt: unknown, duration: number | null | undefined, now: number, fallbackElapsedDays?: number, timing?: RoundTiming | null) {
  const start = typeof startedAt === 'string' ? Date.parse(startedAt) : NaN
  const plannedDays = duration != null && Number.isFinite(duration) && duration > 0 ? duration : null
  if (hasRoundTiming(timing) && Number.isFinite(start) && Number.isFinite(now)) {
    const spec = roundActiveSpec(timing)
    const pauses = timing.pauses ?? []
    const endsAt = spec.to ? Date.parse(spec.to) : Infinity
    const from = new Date(start)
    const { days, completed } = roundDays(timing, from, new Date(Math.min(now, endsAt)))
    const week = activeWeek(spec.windows)
    const daysToGo = plannedDays === null ? null : Math.max(0, plannedDays - (now >= endsAt ? days : completed))
    const openPause = pauses.some(pause => !pause.to && Date.parse(pause.from) <= now)
    // Even a one-day weekly schedule can fit N active dates within N + 1 weeks.
    const horizon = plannedDays === null ? now : Math.max(now, start) + (plannedDays + 1) * 7 * DAY_MS
    const end = plannedDays === null || openPause && days < plannedDays ? null
      : activeDayDate(spec, pauses, { from, to: new Date(Math.min(horizon, endsAt)) }, plannedDays)
    return { day: plannedDays === null ? days : Math.min(days, plannedDays), plannedDays, daysToGo, end,
      timeZone: spec.tz, daysPerWeekend: week.weekendsOnly ? week.days : null,
      weekendsToGo: week.weekendsOnly && daysToGo !== null ? Math.ceil(daysToGo / week.days) : null }
  }
  const elapsed = Number.isFinite(start) ? (now - start) / DAY_MS : fallbackElapsedDays
  // The first 24 hours are Day 1. Countdown includes the part of today still ahead.
  const day = elapsed != null && Number.isFinite(elapsed) ? Math.max(1, Math.floor(elapsed) + 1) : null
  const end = plannedDays !== null && Number.isFinite(start) ? start + plannedDays * DAY_MS : null
  return {
    day: day !== null && plannedDays !== null ? Math.min(day, plannedDays) : day,
    plannedDays,
    end,
    daysToGo: end !== null && Number.isFinite(now) ? Math.max(0, Math.ceil((end - now) / DAY_MS)) : null,
    timeZone: undefined, weekendsToGo: null, daysPerWeekend: null,
  }
}
