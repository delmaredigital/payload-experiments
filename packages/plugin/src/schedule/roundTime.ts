import { activeDays, localDayStart } from './activeTime.js'
import type { ActiveSpec, RoundTiming } from './types.js'

export const DAY_MS = 86_400_000

export function roundActiveSpec(timing: RoundTiming): ActiveSpec {
  const { schedule } = timing
  return { from: schedule?.startAt, to: schedule?.endAt, tz: schedule?.timeZone ?? 'UTC', windows: schedule?.windows ?? [] }
}

export function hasRoundTiming(timing?: RoundTiming | null): timing is RoundTiming {
  return Boolean(timing?.schedule || timing?.pauses?.length)
}

/** Results readers need boundaries only. Pause authors and reasons stay on manager surfaces. */
export function publicRoundTiming({ schedule, pauses }: RoundTiming): RoundTiming {
  return { ...(schedule ? { schedule } : {}), ...(pauses?.length ? { pauses: pauses.map(({ from, to }) => ({ from, to })) } : {}) }
}

export function roundDays(timing: RoundTiming, from: Date, to: Date) {
  const spec = roundActiveSpec(timing)
  const pauses = timing.pauses ?? []
  const openPause = pauses.find(pause => !pause.to && Date.parse(pause.from) <= +to)
  const asOf = openPause ? new Date(openPause.from) : to
  const days = activeDays(spec, pauses, { from, to: asOf })
  const completed = activeDays(spec, pauses, { from, to: localDayStart(spec.tz, asOf) })
  return { days, completed }
}
