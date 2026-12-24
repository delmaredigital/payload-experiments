export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export type ScheduleWindow = { days: Weekday[]; from: string; to: string }

export type ActiveSpec = { from?: string; to?: string; tz: string; windows: ScheduleWindow[] }

export type PauseInterval = { from: string; to?: string; by: string; reason?: string }

export type ExperimentSchedule = { startAt?: string; endAt?: string; timeZone: string; windows: ScheduleWindow[] }

/** The part of the frozen phase record needed to calculate time and progress. */
export type RoundTiming = {
  schedule?: ExperimentSchedule | null
  pauses?: Array<Pick<PauseInterval, 'from' | 'to'>> | null
}
