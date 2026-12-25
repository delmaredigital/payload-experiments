'use client'
import { useId, useRef, useState } from 'react'
import { formatLocalDateTime, isValidTimeZone, parseLocalDateTime } from '../../../schedule/activeTime.js'
import type { ScheduleWindow, Weekday } from '../../../schedule/types.js'
import { Button } from '../../../ui/Button.js'
import { Select, TextInput } from '../../../ui/Inputs.js'
import { SCHEDULE_COPY as C, scheduleDate, scheduleSummary } from '../../copy/schedule.js'
import { SCHEDULE_VALIDATION } from '../../copy/testPage.js'
import type { SectionProps } from '../contracts.js'
import { FieldErrors, ReadOnly, reasonFor, save, useFieldDraft } from './fields.js'
import { ScheduleDateInput } from './ScheduleDateInput.js'
import { Section } from './Section.js'

type WindowDraft = ScheduleWindow & { key: string }
type ScheduleDraft = { timeZone: string; startAt: string; endAt: string; windows: WindowDraft[] }
const days = Object.keys(C.days) as Weekday[]
const weekdaySet = days.slice(0, 5)
const weekendSet = days.slice(5)
const timeZones = ['UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])]
const isClock = (value: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)

export function ScheduleSection({ test, surface }: SectionProps) {
  const id = useId()
  const nextKey = useRef(0)
  const [attempted, setAttempted] = useState(false)
  const doc = test.doc!
  const locked = Boolean(reasonFor(test, 'schedule'))
  const schedule = doc.schedule
  const zone = schedule?.timeZone || surface.timeZone || test.preflight?.scheduleTimeZone || ''
  const saved: ScheduleDraft = {
    timeZone: zone,
    startAt: isValidTimeZone(zone) ? formatLocalDateTime(schedule?.startAt, zone) : '',
    endAt: isValidTimeZone(zone) ? formatLocalDateTime(schedule?.endAt, zone) : '',
    windows: (schedule?.windows ?? []).map((window, index) => ({ ...window, key: `saved-${index}` })),
  }
  const edit = useFieldDraft(test, 'schedule', C.heading, JSON.stringify(saved))
  const draft = JSON.parse(edit.value) as ScheduleDraft
  const current = locked ? saved : draft
  const validZone = isValidTimeZone(current.timeZone)
  const hasSchedule = Boolean(current.startAt || current.endAt || current.windows.length)
  const zoneError = !validZone && hasSchedule ? C.noZone : undefined
  const toInstant = (field: 'startAt' | 'endAt') => {
    if (!current[field] || !validZone) return null
    // Preserve exact saved instants, including the second occurrence of a repeated hour.
    if (saved.timeZone === current.timeZone && saved[field] === current[field] && schedule?.[field]) return schedule[field]
    return parseLocalDateTime(current[field], current.timeZone)
  }
  const startAt = toInstant('startAt')
  const endAt = toInstant('endAt')
  const startError = current.startAt && !startAt ? C.invalidTime : undefined
  const endError = current.endAt && !endAt ? C.invalidTime
    : endAt && startAt && Date.parse(endAt) <= Date.parse(startAt) ? SCHEDULE_VALIDATION.endAt : undefined
  const windowErrors = current.windows.map(window => !window.days.length ? SCHEDULE_VALIDATION.days
    : !isClock(window.from) || !isClock(window.to) ? C.invalidHours : undefined)
  const valid = !zoneError && !startError && !endError && !windowErrors.some(Boolean)
  const disabled = test.statusReadPending || test.stale || edit.saving
  const change = (patch: Partial<ScheduleDraft>) => edit.change(JSON.stringify({ ...draft, ...patch }))
  const summary = validZone && valid ? scheduleSummary({ startAt, endAt, timeZone: current.timeZone, windows: current.windows }, new Date()) : undefined
  function submit() {
    setAttempted(true)
    if (!valid) return
    edit.submit(() => save(test, 'schedule', () => ({ schedule: {
      startAt, endAt, timeZone: draft.timeZone || null,
      windows: draft.windows.map(({ key: _key, ...window }) => window),
    } })))
  }
  return <Section test={test} surface={surface} sectionId="schedule">
    {locked ? <>
      <p>{summary ?? C.noSchedule}</p>
      {validZone && hasSchedule ? <div className="xp-field-grid">
        {startAt ? <ReadOnly label={C.savedStart} value={scheduleDate(new Date(startAt), zone)} /> : null}
        {endAt ? <ReadOnly label={C.savedEnd} value={scheduleDate(new Date(endAt), zone)} /> : null}
        <ReadOnly label={C.timeZone} value={zone} />
      </div> : null}
    </> : <>
      <Select id={`${id}-zone`} label={C.timeZone} help={validZone ? C.zoneHelp : attempted && zoneError ? undefined : C.noZone} value={draft.timeZone} disabled={disabled} error={attempted ? zoneError : undefined}
        onChange={event => change({ timeZone: event.target.value })}>
        <option value="" disabled>{C.chooseZone}</option>
        {[...new Set([...(draft.timeZone ? [draft.timeZone] : []), ...timeZones])].map(value => <option key={value} value={value}>{value}</option>)}
      </Select>
      <div className="xp-field-grid">
        <ScheduleDateInput label={C.start} value={draft.startAt} error={attempted ? startError : undefined}
          disabled={disabled || !validZone} onChange={event => change({ startAt: event.target.value })} />
        <ScheduleDateInput label={C.end} value={draft.endAt} error={attempted ? endError : undefined}
          disabled={disabled || !validZone} onChange={event => change({ endAt: event.target.value })} />
      </div>
      <div className="xp-schedule-windows">
        <h3>{C.windows}</h3><p className="xp-ui-help">{C.windowHelp}</p>
        {draft.windows.map((window, index) => {
          const windowId = `${id}-${window.key}`
          const error = attempted ? windowErrors[index] : undefined
          const update = (partial: Partial<ScheduleWindow>) => change({ windows: draft.windows.map(row =>
            row.key === window.key ? { ...row, ...partial } : row) })
          return <fieldset className="xp-schedule-window" key={window.key} disabled={disabled || !validZone}
            aria-describedby={error ? `${windowId}-error` : undefined}>
            <legend>{C.window(index + 1)}</legend>
            <div className="xp-ui-button-group">
              {days.map(day => <Button key={day} size="sm" aria-label={C.fullDays[day]} aria-pressed={window.days.includes(day)}
                className="xp-schedule-day" onClick={() => update({ days: days.filter(candidate =>
                  candidate === day ? !window.days.includes(candidate) : window.days.includes(candidate)) })}>{C.days[day]}</Button>)}
            </div>
            <div className="xp-ui-button-group">
              <Button size="sm" variant="quiet" onClick={() => update({ days: weekdaySet })}>{C.weekdays}</Button>
              <Button size="sm" variant="quiet" onClick={() => update({ days: weekendSet })}>{C.weekends}</Button>
            </div>
            <div className="xp-field-grid">
              <TextInput id={`${windowId}-from`} type="time" label={C.from} help={draft.timeZone} value={window.from}
                onChange={event => update({ from: event.target.value })} />
              <TextInput id={`${windowId}-to`} type="time" label={C.to} help={draft.timeZone} value={window.to}
                onChange={event => update({ to: event.target.value })} />
            </div>
            {window.from && window.to && window.to <= window.from ? <p className="xp-ui-help">{C.overnight}</p> : null}
            {error ? <p id={`${windowId}-error`} className="xp-ui-error" role="alert">{error}</p> : null}
            <Button variant="quiet" size="sm" onClick={() => change({ windows: draft.windows.filter(row => row.key !== window.key) })}>
              {C.remove(index + 1)}
            </Button>
          </fieldset>
        })}
        <Button size="sm" disabled={disabled || !validZone} onClick={() => change({ windows: [
          ...draft.windows, { key: `new-${nextKey.current++}`, days: [], from: '09:00', to: '17:00' },
        ] })}>{C.add}</Button>
      </div>
      {summary ? <p>{summary}</p> : null}
    </>}
    <FieldErrors test={test} path="schedule" />
    {edit.dirty ? <div className="xp-ui-button-group">
      {edit.conflict ? <p role="alert">{C.changed}</p> : null}
      {!locked ? <Button busy={edit.saving} disabled={disabled || edit.conflict} onClick={submit}>{C.save}</Button> : null}
      <Button variant="quiet" disabled={edit.saving} onClick={() => { edit.discard(); setAttempted(false) }}>{C.discard}</Button>
    </div> : null}
  </Section>
}
