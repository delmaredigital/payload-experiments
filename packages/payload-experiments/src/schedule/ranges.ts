export type Claim = { from: Date; to: Date | null }

/** Occupancy uses the outer bounds of a round, including when it has recurring windows. */
export function claimRange(phase: {
  startedAt: string | Date
  schedule?: { startAt?: string | null; endAt?: string | null } | null
}): Claim {
  return {
    from: new Date(phase.schedule?.startAt ?? phase.startedAt),
    to: phase.schedule?.endAt == null ? null : new Date(phase.schedule.endAt),
  }
}

export function rangesOverlap(a: Claim, b: Claim): boolean {
  const aFrom = a.from.getTime(), bFrom = b.from.getTime()
  const aTo = a.to?.getTime() ?? Infinity, bTo = b.to?.getTime() ?? Infinity
  return Math.max(aFrom, bFrom) < Math.min(aTo, bTo)
}
