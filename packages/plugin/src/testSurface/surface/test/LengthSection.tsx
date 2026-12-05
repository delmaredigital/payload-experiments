'use client'
import { Button } from '../../../ui/Button.js'
import type { SectionProps } from '../contracts.js'
import { TEST_PAGE as C, scheduledEstimateCopy, suggestedWeeks, weeksHint } from '../../copy/testPage.js'
import { activeWeek } from '../../../schedule/activeTime.js'
import { roundProgress } from '../../format/roundProgress.js'
import { createDateFormatter } from '../../format/date.js'
import { durationSuggestion } from './testPage.model.js'
import { FieldErrors, positiveInteger, ReadOnly, reasonFor, save, TextEdit } from './fields.js'
import { useDateFormatter } from '../../format/useDateFormatter.js'
import { Section } from './Section.js'

export function LengthSection({ test, surface }: SectionProps) {
  const formatDate = useDateFormatter()
  const doc = test.doc!
  const reason = reasonFor(test, 'analysis')
  const days = doc.analysis?.plannedDurationDays ?? 28
  const suggestion = !reason ? durationSuggestion(test.preflight, days) : null
  const noEstimateHint = doc.analysis?.reachPerDay == null ? C.noSuggestion
    : doc.metrics?.primary == null ? C.chooseGoalSuggestion : C.insufficientGoalData
  const windows = doc.schedule?.windows ?? []
  const week = activeWeek(windows)
  const zone = doc.schedule?.timeZone || surface.timeZone || test.preflight?.scheduleTimeZone
  const schedule = zone && (windows.length || doc.schedule?.startAt || doc.schedule?.endAt)
    ? { startAt: doc.schedule?.startAt ?? undefined, endAt: doc.schedule?.endAt ?? undefined, timeZone: zone, windows } : undefined
  const pauses = doc.status === 'paused' && doc.pausedAt ? [{ from: doc.pausedAt }] : []
  const progress = roundProgress(doc.startedAt, days, Date.now(), undefined, { schedule, pauses })
  const required = ['manual', 'viewport'].includes(doc.exposurePolicy)
  const change = (field: 'reachPerDay' | 'plannedDurationDays', raw: string) => save(test, 'analysis', () => ({ analysis: { ...test.doc!.analysis, [field]: raw.trim() ? Number(raw) : null } }))
  return <Section surface={surface} test={test} sectionId="length">
    <div className="xp-field-grid">
      {!reason || test.fieldDrafts?.['analysis.reachPerDay'] ? <div key="reach">
        <TextEdit test={test} draftKey="analysis.reachPerDay" label={required ? `${C.reach} ${C.required}` : C.reach} value={doc.analysis?.reachPerDay ?? ''} type="number" min={1} reason={reason} help={!reason ? C.reachHelp : undefined}
          required={required && !reason} onCommit={value => change('reachPerDay', value)} />
        <FieldErrors test={test} path="analysis.reachPerDay" />
      </div> : null}
      <div key="duration"><TextEdit test={test} label={schedule ? C.activeDuration : C.duration} value={days} type="number" min={1} reason={reason} isValid={positiveInteger}
        onCommit={value => change('plannedDurationDays', value)} help={!reason ? weeksHint(days, week.days, week.weekendsOnly) : undefined} />
        <FieldErrors test={test} path="analysis.plannedDurationDays" /></div>
      {reason ? <ReadOnly label={C.endDate} value={(zone ? createDateFormatter(zone) : formatDate)(progress.end)} /> : null}
    </div>
    {suggestion ? <div className="xp-duration-suggestion xp-ui-button-group"><p>{zone && windows.length
      ? scheduledEstimateCopy(suggestion.weeks, week.weekendsOnly, windows, zone, new Date()) : suggestedWeeks(suggestion.weeks)}</p>
      <Button onClick={() => save(test, 'analysis', () => ({ analysis: { ...test.doc!.analysis,
        plannedDurationDays: suggestion.plannedDurationDays, sequentialTuningParameter: suggestion.sequentialTuningParameter,
      } }))}>{C.apply}</Button>{!suggestion.feasible ? <p>{C.infeasible}</p> : null}</div>
      : !reason && !test.preflight?.estimate ? <p>{noEstimateHint}</p> : null}
    {test.errors.analysis ? <p role="alert">{test.errors.analysis}</p> : null}
  </Section>
}
