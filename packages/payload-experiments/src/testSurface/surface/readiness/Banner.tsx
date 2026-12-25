'use client'
import { canStartTest, readyToStart } from '../../readinessRead.js'
import { useEffect, useState, type ReactNode, type Ref } from 'react'
import { Button } from '../../../ui/Button.js'
import { actionWaitMessage, SaveStatus, saveStatusMessage } from './SaveStatus.js'
import { jumpToSection } from '../test/jumpToSection.js'
import type { SectionId, SectionProps } from '../contracts.js'
import type { ActionDecision, ExperimentAction } from '../../actions/actions.model.js'
import { actionGroupLabel, availableActions, buildAudienceAction } from '../../actions/actions.model.js'
import { createApi } from '../../api.js'
import { TEST_PAGE } from '../../copy/testPage.js'
import { READINESS_COPY as C, decidedCopy, fixBeforeStart, fixFieldsNext, runningCopy, stoppedCopy } from '../../copy/readiness.js'
import { useScheduleClock } from '../../format/useScheduleClock.js'
import { scheduleStatus } from '../../format/scheduleStatus.js'
import { useDateFormatter } from '../../format/useDateFormatter.js'
import { testProgress, displayDate, blockingSteps, pageReadinessContext, errorSection } from './readiness.model.js'
import type { SummaryResponse } from '../../../types/endpoints.js'
import { LifecycleButton, LifecycleDialog } from '../../actions/LifecycleAction.js'
import { preflightPlacementLabel } from '../../placements/placementLabels.js'

import { BlockerList } from './BlockerList.js'

export function ReadinessContent({ test, surface, resultsVersion, embedded = false, barRef }: SectionProps & { embedded?: boolean; barRef?: Ref<HTMLDivElement> }) {
  const formatDate = useDateFormatter()
  const [selected, setSelected] = useState<ExperimentAction | null>(null)
  const [audience, setAudience] = useState<{ phase?: number; summary: SummaryResponse[string] }>()
  const doc = test.doc!
  const summary = audience?.phase === doc.phase ? audience?.summary : undefined
  const now = useScheduleClock([doc], surface.timeZone)
  const schedule = scheduleStatus(doc, now, test.preflight?.timing ?? summary?.timing, surface.timeZone, test.preflight?.pauseAttribution)
  const progress = schedule.status === 'running' ? testProgress(doc, now, summary?.timing) : null
  useEffect(() => {
    let active = true
    // Refreshes retain the last count for this round while loading.
    if (surface.canReadResults && (schedule.status === 'running' || schedule.status === 'paused')) {
      void Promise.resolve().then(() => active ? createApi(surface.apiRoute).summary([doc.id]) : undefined).then(result => {
        if (!result?.ok) return
        const next = result.data?.[doc.id]
        if (active && next && Number.isFinite(next.exposures)) setAudience({ phase: doc.phase, summary: next })
      }).catch(() => { /* Keep the last successful count when a refresh fails. */ })
    }
    return () => { active = false }
  }, [doc.id, schedule.status, doc.phase, surface.apiRoute, surface.canReadResults, resultsVersion])
  const decision = doc.decision as ActionDecision | undefined
  const winner = actionGroupLabel(decision?.winnerArm ?? 'control', doc.arms.find(item => item.key === decision?.winnerArm)?.label)
  const labelledPreflight = test.preflight ? { ...test.preflight, checks: test.preflight.checks.map(check => check.code === 'placement-unchecked' ? { ...check, detail: { ...check.detail as object, title: preflightPlacementLabel(check.detail, test.preflight!, surface.adminRoute).title } } : check) } : null
  const readinessBlockers = blockingSteps(labelledPreflight, pageReadinessContext(doc, test.preflight, surface))
  const setup = doc.status === 'draft' || doc.status === 'stopped'
  const ready = readyToStart(test, surface.editorPlacementMessage)
  const startEnabled = canStartTest(test, surface.editorPlacementMessage)
  const wait = setup ? actionWaitMessage(test) : undefined
  const blockers: Array<{ section: SectionId | 'header'; sentence: string; code: string; arm?: string; rule?: number }> = [...readinessBlockers]
  if (wait && !test.stale) blockers.unshift({ section: 'header', sentence: wait, code: 'unsaved' })
  else if (!test.preflight && !test.preflightError) blockers.unshift({ section: 'header', sentence: C.checking, code: 'checking' })
  const errorSections = [...new Set(Object.keys(test.errors).filter(path => path !== '_section').map(path => errorSection(path) ?? 'what'))]
  for (const section of errorSections.reverse()) blockers.unshift({ section, sentence: test.stale ? C.reloadFirst : fixFieldsNext(TEST_PAGE.sections[section]), code: `validation:${section}` })
  if (test.errors._section || test.stale) blockers.unshift({ section: 'what', sentence: test.stale ? C.reloadFirst : C.reloadAfterError, code: 'save-error' })
  // Each section already shows its own readiness problems; the bar points to the first instead of repeating them.
  // A failed readiness read stays in the bar, beside its Try again.
  const inline = new Set(readinessBlockers.filter(step => step.section !== 'header' && step.sentence !== test.preflightRead?.message))
  const barSteps = blockers.filter(step => !(inline as Set<object>).has(step))
  const firstInline = readinessBlockers.find(step => inline.has(step))
  const startReason = wait ?? blockers[0]?.sentence ?? test.preflightError ?? (!ready ? C.checking : undefined)
  const actions = availableActions({ ...doc, decision, now, timeZone: surface.timeZone, canManage: surface.canManage, canReadResults: surface.canReadResults })
    .filter(action => action.id !== 'delete' && (!embedded || !['decide', 'release-pages'].includes(action.id)))
  const sentence = test.statusReadPending ? C.checking : setup ? ready && !blockers.length ? C.ready : null
    : progress ? runningCopy(displayDate(doc.startedAt, formatDate), summary?.exposures ?? null, progress.daysToGo, progress.weekendsToGo)
      : doc.status === 'decided' ? decidedCopy(displayDate(doc.decidedAt, formatDate), winner) : doc.status === 'archived' ? C.archived : null
  return <>
    <div ref={barRef} className="xp-test-readiness-bar" role="region" aria-label={C.label} data-dialog-background><div className={`xp-readiness xp-readiness--${setup && ready && !blockers.length ? 'ready' : 'neutral'} xp-readiness--bar xp-tests-container`}>
    {!test.statusReadPending && doc.status === 'stopped' ? <p>{stoppedCopy(displayDate(doc.stoppedAt, formatDate))}</p> : null}
    <div className="xp-readiness__state">
      <SaveStatus test={test} messageInBlockerList={setup && !!test.preflight && !test.preflightError} />{sentence && (saveStatusMessage(test) || test.preflightError) ? <span className="xp-readiness__separator" aria-hidden="true">·</span> : null}
      {sentence ? <p role="status">{sentence}</p> : null}
      {!test.statusReadPending && embedded && schedule.line ? <p role="status">{schedule.line}</p> : null}
      {setup ? <BlockerList steps={barSteps} renderSentence={(_, index) => {
        const step = barSteps[index]!
        return step.section === 'header' ? step.sentence : <StepLink step={step}>{step.sentence}</StepLink>
      }} /> : null}
      {setup && firstInline ? <p className="xp-readiness__fix xp-ui-error"><span aria-hidden="true">⊗ </span><StepLink step={firstInline}>{fixBeforeStart(inline.size)}</StepLink></p> : null}
    </div>
    <div className="xp-readiness__actions">
      {setup && readinessBlockers.length > 0 && !test.preflightRead?.message && !test.statusReadPending
        ? <Button variant="quiet" disabled={test.preflightPending || !!selected} onClick={() => { void test.refreshPreflight(true) }}>{C.refresh}</Button> : null}
      {setup && surface.canManage && readinessBlockers.some(step => step.code === 'cohort-build-timeout')
        ? <LifecycleButton action={buildAudienceAction} disabled={!!wait || test.statusReadPending || test.preflightPending} onClick={() => setSelected(buildAudienceAction)} /> : null}
      {actions.map(item => {
        if (test.statusReadPending) return null
        const reason = item.id === 'start' ? startReason : item.unavailable
        // The bar holds the status and the actions only: no help lines under buttons, so every button lines up.
        return <LifecycleButton key={item.id} action={item.hint ? { ...item, hint: undefined } : item} reason={reason} showReason={item.id !== 'start'}
          disabled={item.id === 'start' && !startEnabled} onClick={() => setSelected(item)} />
      })}
    </div>
    </div></div>
    {selected ? <LifecycleDialog test={test} surface={surface} action={selected} onClose={() => setSelected(null)} /> : null}
  </>
}

function StepLink({ step, children }: { step: { section: SectionId | 'header'; arm?: string; rule?: number }; children: ReactNode }) {
  return <a href={step.rule === undefined ? `#section-${step.section}` : `#xp-targeting-${step.rule}`} onClick={event => {
    event.preventDefault(); if (step.section !== 'header') jumpToSection(step.section, step.arm, step.rule, event.currentTarget.ownerDocument)
  }}>{children}</a>
}
