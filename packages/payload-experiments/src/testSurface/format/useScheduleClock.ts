'use client'
import { useEffect, useState } from 'react'
import { scheduleStatus } from './scheduleStatus.js'

/** Refresh a mounted surface when its next scheduled label or action changes. */
export function useScheduleClock(tests: readonly Parameters<typeof scheduleStatus>[0][], defaultZone?: string) {
  const [, refresh] = useState(0)
  const now = Date.now()
  const next = tests.reduce((earliest, test) => {
    const change = test.status === 'paused' ? Date.parse(test.schedule?.endAt ?? '') : scheduleStatus(test, now, undefined, defaultZone).at
    return change !== undefined && change > now ? Math.min(earliest, change) : earliest
  }, Infinity)
  useEffect(() => {
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => refresh(value => value + 1), Math.max(1, Math.min(next - Date.now(), 2 ** 31 - 1)))
    return () => clearTimeout(timer)
  }, [next, now])
  return now
}
