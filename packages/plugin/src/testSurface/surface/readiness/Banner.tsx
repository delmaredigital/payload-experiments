'use client'
import { canStartTest, hasBrowserWritablePrimary, readyToStart } from '../../readinessRead.js'
import { useEffect, useState } from 'react'
import { actionWaitMessage, SaveStatus, saveStatusMessage } from './SaveStatus.js'
import { jumpToSection } from '../test/jumpToSection.js'
import type { SectionId, SectionProps } from '../contracts.js'
import type { ActionDecision, ExperimentAction } from '../../actions/actions.model.js'
import { actionGroupLabel, availableActions } from '../../actions/actions.model.js'
import { createApi } from '../../api.js'
import { TEST_PAGE } from '../../copy/testPage.js'
import { READINESS_COPY as C, decidedCopy, fixFieldsNext, runningCopy, stoppedCopy } from '../../copy/readiness.js'
import { METRICS_COPY } from '../../copy/metrics.js'
import { READINESS, daysRemaining, displayDate, blockingSteps, pageReadinessContext, errorSection } from './readiness.model.js'
import { LifecycleButton, LifecycleDialog } from '../../actions/LifecycleAction.js'
import { preflightPlacementLabel } from '../../placements/placementLabels.js'
import { placementUncheckedCopy } from '../../copy/readiness.js'
import { useTransition } from './useTransition.js'

import { BlockerList } from './BlockerList.js'

export function ReadinessContent({ test, surface, resultsVersion, embedded = false }: SectionProps & { embedded?: boolean }) {
  const [selected, setSelected] = useState<ExperimentAction | null>(null)
  const [audience, setAudience] = useState<{ phase?: number; people: number }>()
  const transition = useTransition(test, undefined, surface)
  const doc = test.doc!
  const people = audience?.phase === doc.phase ? audience?.people ?? null : null
  useEffect(() => {
    let active = true
    // Refreshes retain the last count for this round while loading.
    if (surface.canReadResults && doc.status === 'running') {
      void Promise.resolve().then(() => active ? createApi(surface.apiRoute).summary([doc.id]) : undefined).then(result => {
        if (!result?.ok) return
        const count = result.data?.[doc.id]?.exposures
        if (active && typeof count === 'number' && Number.isFinite(count)) setAudience({ phase: doc.phase, people: count })
      }).catch(() => { /* Keep the last successful count when a refresh fails. */ })
    }
    return () => { active = false }
  }, [doc.id, doc.status, doc.phase, surface.apiRoute, surface.canReadResults, resultsVersion])
  const decision = doc.decision as ActionDecision | undefined
  const winner = actionGroupLabel(decision?.winnerArm ?? 'control', doc.arms.find(item => item.key === decision?.winnerArm)?.label)
  const labelledPreflight = test.preflight ? { ...test.preflight, checks: test.preflight.checks.map(check => check.code === 'placement-unchecked' ? { ...check, detail: { ...check.detail as object, title: preflightPlacementLabel(check.detail, test.preflight!, surface.adminRoute).title } } : check) } : null
  const readinessBlockers = blockingSteps(labelledPreflight, pageReadinessContext(doc, test.preflight, surface))
  const setup = doc.status === 'draft' || doc.status === 'stopped'
  const ready = readyToStart(test, surface.editorPlacementMessage)
  const startEnabled = !transition.checking && canStartTest(test, surface.editorPlacementMessage)
  const wait = setup ? actionWaitMessage(test) : undefined
  const blockers: Array<{ section: SectionId | 'header'; sentence: string; code: string; arm?: string }> = [...readinessBlockers]
  if (wait && !test.stale) blockers.unshift({ section: 'header', sentence: wait, code: 'unsaved' })
  else if (!test.preflight && !test.preflightError) blockers.unshift({ section: 'header', sentence: C.checking, code: 'checking' })
  const errorSections = [...new Set(Object.keys(test.errors).filter(path => path !== '_section').map(path => errorSection(path) ?? 'what'))]
  for (const section of errorSections.reverse()) blockers.unshift({ section, sentence: test.stale ? C.reloadFirst : fixFieldsNext(TEST_PAGE.sections[section]), code: `validation:${section}` })
  if (test.errors._section || test.stale) blockers.unshift({ section: 'what', sentence: test.stale ? C.reloadFirst : C.reloadAfterError, code: 'save-error' })
  const startReason = wait ?? blockers[0]?.sentence ?? test.preflightError ?? (!ready ? C.checking : undefined)
  const actions = availableActions({ ...doc, decision, canManage: surface.canManage, canReadResults: surface.canReadResults })
    .filter(action => action.id !== 'delete' && (!embedded || !['decide', 'release-pages'].includes(action.id)))
  const sentence = test.statusReadPending ? C.checking : transition.busy ? C.changing : setup ? ready && !blockers.length ? C.ready : null
    : doc.status === 'running' ? runningCopy(displayDate(doc.startedAt), people, daysRemaining(doc, Date.now()))
      : doc.status === 'decided' ? decidedCopy(displayDate(doc.decidedAt), winner) : C.archived
  return <div className={`xp-readiness xp-readiness--${setup && ready && !blockers.length && !transition.busy ? 'ready' : 'neutral'} xp-readiness--bar xp-tests-container`}>
    {setup && test.preflight?.checks.some(check => check.code === 'page-targets-unchecked' && check.warning) ? <p>{C.uncheckedPages}</p> : null}
    {!test.statusReadPending && setup && hasBrowserWritablePrimary(test.preflight, doc.metrics?.primary)
      ? <p className="xp-readiness__warning"><span aria-hidden="true">⚠ </span>{METRICS_COPY.browserWritablePrimary}</p> : null}
    {test.preflight?.checks.filter(check => check.code === 'make-content-unsupported' && check.warning).map(check => <p key={check.code}>{READINESS[check.code].next(check.detail, doc)}</p>)}
    {test.preflight?.checks.filter(check => check.warning && ['goal-in-some-versions', 'placement-unchecked'].includes(check.code)).map((check, index) => {
      const placement = check.code === 'placement-unchecked' ? preflightPlacementLabel(check.detail, test.preflight!, surface.adminRoute) : undefined
      return <p key={`${check.code}:${index}`}>{placement ? placement.href ? <a href={placement.href}>{placementUncheckedCopy(placement.title)}</a> : placementUncheckedCopy(placement.title) : READINESS[check.code].next(check.detail, doc)}</p>
    })}
    {[...new Map(test.preflight?.goalNotes?.map(note => [String(note.metricId), note])).values()].map(note => <p className="xp-readiness__warning" key={note.metricId}><span aria-hidden="true">⚠ </span>{note.message}</p>)}
    {!test.statusReadPending && doc.status === 'stopped' ? <p>{stoppedCopy(displayDate(doc.stoppedAt))}</p> : null}
    <div className="xp-readiness__state">
      <SaveStatus test={test} messageInBlockerList={setup && !!test.preflight && !test.preflightError} />{sentence && (saveStatusMessage(test) || test.preflightError) ? <span className="xp-readiness__separator" aria-hidden="true">·</span> : null}
      {sentence ? <p role="status">{sentence}</p> : null}
      {setup ? <BlockerList steps={blockers} renderSentence={(_, index) => {
        const step = blockers[index]!
        return step.section === 'header' ? step.sentence : <a href={`#section-${step.section}`} onClick={event => {
          event.preventDefault(); if (step.section !== 'header') jumpToSection(step.section, step.arm)
        }}>{step.sentence}</a>
      }} /> : null}
    </div>
    <div className="xp-readiness__actions">
      {actions.map(item => {
        if (test.statusReadPending) return null
        const reason = item.id === 'start' ? startReason : item.unavailable
        return <LifecycleButton key={item.id} action={embedded && item.hint ? { ...item, hint: undefined } : item} reason={reason} showReason={item.id !== 'start'}
          busy={transition.busy} disabled={item.id === 'start' && !startEnabled} onClick={() => {
            if (item.id === 'start' && doc.status === 'draft') void transition.run('start', () => createApi(surface.apiRoute).start(doc.id, doc.phase))
            else setSelected(item)
          }} />
      })}
    </div>
    {transition.error ? <p role="alert">{transition.error}</p> : null}
    {selected ? <LifecycleDialog test={test} surface={surface} action={selected} onClose={() => setSelected(null)} /> : null}
  </div>
}
