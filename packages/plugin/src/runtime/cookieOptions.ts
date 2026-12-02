// 400 days after the end of the December 2, 2026 rollout day (UTC).
export const LEGACY_COOKIE_CUTOFF_MS = Date.UTC(2028, 0, 7)
export const DAY_MS = 86_400_000

export function assertCookieOptions({ maxAgeDays, legacyCutoff }: { maxAgeDays: number; legacyCutoff?: string }): void {
  if (!Number.isFinite(maxAgeDays) || maxAgeDays * DAY_MS < 1000 || maxAgeDays > 400) {
    throw new Error('Experiments cookie.maxAgeDays must be a number from one second in days (1/86400) through 400.')
  }
  if (legacyCutoff !== undefined) {
    const cutoff = typeof legacyCutoff === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(legacyCutoff) ? Date.parse(legacyCutoff) : NaN
    if (!Number.isFinite(cutoff) || cutoff > LEGACY_COOKIE_CUTOFF_MS
      || new Date(cutoff).toISOString().slice(0, 10) !== legacyCutoff) {
      throw new Error('Experiments cookie.legacyCutoff must be a UTC date (YYYY-MM-DD) on or before 2028-01-07.')
    }
  }
}
