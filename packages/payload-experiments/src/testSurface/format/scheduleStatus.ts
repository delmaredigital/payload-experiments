import { isActive, isValidTimeZone, nextActiveChange } from '../../schedule/activeTime.js'
import type { RoundTiming } from '../../schedule/types.js'
import type { PauseAttribution } from '../../types/endpoints.js'
import type { TestDocument } from '../surface/testDocument.model.js'
import { SCHEDULE_COPY as C, scheduleDate } from '../copy/schedule.js'
import { displayStatus } from '../labels.js'
import { roundProgress } from './roundProgress.js'

type ScheduleStatus = Pick<TestDocument, 'status' | 'startedAt' | 'schedule' | 'pausedAt' | 'pauseReason' | 'analysis'>

export function scheduleStatus(doc: ScheduleStatus, now: number, timing?: RoundTiming | null, defaultZone?: string, attribution?: PauseAttribution) {
  const status = displayStatus(doc, now)
  const saved = doc.schedule ?? timing?.schedule
  const configuredZone = saved?.timeZone || defaultZone
  const zone = configuredZone && isValidTimeZone(configuredZone) ? configuredZone : 'UTC'
  const date = new Date(now)
  const startedAt = Date.parse(doc.startedAt ?? '')
  const endAt = Date.parse(saved?.endAt ?? '')
  if (status === 'scheduled') return { status, line: C.starts(scheduleDate(new Date(startedAt), zone, 'day', date)), at: startedAt }
  if (status === 'paused') {
    const pause = timing?.pauses?.find(item => !item.to)
    const paused = Date.parse(doc.pausedAt ?? pause?.from ?? '')
    const pauses = doc.pausedAt && !pause ? [...timing?.pauses ?? [], { from: doc.pausedAt }] : timing?.pauses
    const schedule = timing ? timing.schedule : saved && (saved.startAt || saved.endAt || saved.windows?.length)
      ? { timeZone: zone, windows: saved.windows ?? [], startAt: saved.startAt ?? undefined, endAt: saved.endAt ?? undefined } : undefined
    const progress = roundProgress(doc.startedAt, doc.analysis?.plannedDurationDays, now, undefined, { schedule, pauses })
    const pauseDate = Number.isFinite(paused) ? new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' }).format(paused) : undefined
    const name = attribution?.pausedAt === (doc.pausedAt ?? null) ? attribution.name : undefined
    return { status, line: C.paused(progress.day == null ? '' : C.day(progress.day, progress.plannedDays), pauseDate, doc.pauseReason?.trim(), name) }
  }
  if (status !== 'running') {
    const start = Date.parse(doc.schedule?.startAt ?? '')
    return { status, at: (status === 'draft' || status === 'stopped') && start > now ? start : undefined }
  }
  if (endAt <= now) return { status, line: C.ended(scheduleDate(new Date(endAt), zone, 'day', date)) }
  if (!saved?.windows?.length) return { status, at: Number.isFinite(endAt) ? endAt : undefined }
  const next = nextActiveChange({ tz: zone, from: doc.startedAt ?? undefined, to: saved.endAt ?? undefined, windows: saved.windows }, date)
  if (!next) {
    const active = isActive({ tz: zone, from: doc.startedAt ?? undefined, to: saved.endAt ?? undefined, windows: saved.windows }, [], date)
    return { status, line: active ? C.onNow : C.offNow, at: Number.isFinite(endAt) ? endAt : undefined }
  }
  const localDay = new Intl.DateTimeFormat('en-US', { timeZone: zone, dateStyle: 'short' })
  const sameDay = localDay.format(date) === localDay.format(next.at)
  const when = scheduleDate(next.at, zone, sameDay ? 'time' : 'weekday')
  return { status, line: next.active ? C.off(when) : C.on(when), at: +next.at }
}
