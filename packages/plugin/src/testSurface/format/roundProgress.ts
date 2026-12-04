const dayMs = 86_400_000

export function roundProgress(startedAt: unknown, duration: number | null | undefined, now: number, fallbackElapsedDays?: number) {
  const start = typeof startedAt === 'string' ? Date.parse(startedAt) : NaN
  const plannedDays = duration != null && Number.isFinite(duration) && duration > 0 ? duration : null
  const elapsed = Number.isFinite(start) ? (now - start) / dayMs : fallbackElapsedDays
  // The first 24 hours are Day 1. Countdown includes the part of today still ahead.
  const day = elapsed != null && Number.isFinite(elapsed) ? Math.max(1, Math.floor(elapsed) + 1) : null
  const end = plannedDays !== null && Number.isFinite(start) ? start + plannedDays * dayMs : null
  return {
    day: day !== null && plannedDays !== null ? Math.min(day, plannedDays) : day,
    plannedDays,
    end,
    daysToGo: end !== null && Number.isFinite(now) ? Math.max(0, Math.ceil((end - now) / dayMs)) : null,
  }
}
