'use client'
import { canStartTest, hasBrowserWritablePrimary, readyToStart } from '../../../testSurface/readinessRead.js'
import { BlockerList } from '../../../testSurface/surface/readiness/BlockerList.js'
import { ReadinessReadStatus } from '../../../testSurface/surface/readiness/SaveStatus.js'
import { surfaceUrls } from '../../../testSurface/surfaceUrls.js'
import { Fragment, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { formatAdminURL } from 'payload/shared'
import type { ResultsResponse } from '../../../types/endpoints.js'
import type { SectionProps } from '../../../testSurface/surface/contracts.js'
import { useXpStepNav } from '../useXpStepNav.js'
import { SurfaceShell } from '../SurfaceShell.js'
import { Button } from '../../../ui/Button.js'
import { Banner, StatusChip } from '../../../ui/Feedback.js'
import { createApi } from '../../../testSurface/api.js'
import { availableActions, actionGroupLabel } from '../../../testSurface/actions/actions.model.js'
import type { ActionDecision, ExperimentAction } from '../../../testSurface/actions/actions.model.js'
import { LifecycleButton, LifecycleDialog } from '../../../testSurface/actions/LifecycleAction.js'
import { DeleteTestAction } from '../../../testSurface/surface/test/DeleteTest.js'
import { READINESS, testProgress, displayDate, blockingSteps, pageReadinessContext } from '../../../testSurface/surface/readiness/readiness.model.js'
import type { SummaryResponse } from '../../../types/endpoints.js'
import { READINESS_COPY as R, runningCopy, stoppedCopy, decidedCopy } from '../../../testSurface/copy/readiness.js'
import { useScheduleClock } from '../../../testSurface/format/useScheduleClock.js'
import { scheduleStatus } from '../../../testSurface/format/scheduleStatus.js'
import { useDateFormatter } from '../../../testSurface/format/useDateFormatter.js'
import { RESULTS_COPY as C } from '../../../testSurface/copy/results.js'
import { METRICS_COPY } from '../../../testSurface/copy/metrics.js'
import { TEST_PAGE } from '../../../testSurface/copy/testPage.js'
import type { ResultsPageParts } from '../../../testSurface/surface/results/ResultsBody.js'

export function ResultsHeader({ test, surface, resultsVersion, children, roundActions, editOnPage, refresh, released }: SectionProps & ResultsPageParts) {
  const formatDate = useDateFormatter()
  const doc = test.doc!
  const [selected, setSelected] = useState<ExperimentAction | null>(null)
  const [audience, setAudience] = useState<{ phase?: number; summary: SummaryResponse[string] }>()
  const summary = audience?.phase === doc.phase ? audience?.summary : undefined
  const now = useScheduleClock([doc], surface.timeZone)
  const timing = test.preflight?.timing ?? (summary?.timing?.phase === doc.phase ? summary?.timing : undefined)
  const schedule = scheduleStatus(doc, now, timing, surface.timeZone, test.preflight?.pauseAttribution)
  const progress = schedule.status === 'running' ? testProgress(doc, now, summary?.timing) : null
  useEffect(() => {
    let active = true
    if (surface.canReadResults && (schedule.status === 'running' || schedule.status === 'paused')) {
      void createApi(surface.apiRoute).summary([doc.id]).then(result => {
        const next = result.ok ? result.data?.[doc.id] : undefined
        if (active && next && Number.isFinite(next.exposures)) setAudience({ phase: doc.phase, summary: next })
      }).catch(() => { /* Retain the last successful summary while refreshing. */ })
    }
    return () => { active = false }
  }, [doc.id, schedule.status, doc.phase, surface.apiRoute, surface.canReadResults, resultsVersion])
  const decision = doc.decision as ActionDecision | undefined
  const winner = actionGroupLabel(decision?.winnerArm ?? 'control', doc.arms.find(item => item.key === decision?.winnerArm)?.label)
  const available = availableActions({ ...doc, decision, now, timeZone: surface.timeZone, canManage: surface.canManage, canReadResults: surface.canReadResults })
  const setup = doc.status === 'draft' || doc.status === 'stopped'
  const blockers = blockingSteps(test.preflight, pageReadinessContext(doc, test.preflight, surface))
  const ready = readyToStart(test)
  const startReason = test.preflightError ?? blockers[0]?.sentence ?? (!ready ? R.checking : undefined)
  const sentence = test.statusReadPending ? R.checking : progress ? runningCopy(displayDate(doc.startedAt, formatDate), summary?.exposures ?? null, progress.daysToGo, progress.weekendsToGo)
    : doc.status === 'stopped' ? stoppedCopy(displayDate(doc.stoppedAt, formatDate))
      : doc.status === 'decided' ? decidedCopy(displayDate(doc.decidedAt, formatDate), winner) : doc.status === 'archived' ? R.archived : null
  const testURL = formatAdminURL({ adminRoute: surface.adminRoute, path: `/experiments/${encodeURIComponent(String(doc.id))}` })
  const pageEditors = [...new Set(test.preflight?.pagePlacements?.flatMap(page => page.editorUrl ? [page.editorUrl] : []) ?? [])]
  const pageEditor = pageEditors.length ? <Button size="sm" href={pageEditors.length === 1 ? pageEditors[0]! : `${testURL}#section-versions`}>{TEST_PAGE.editOnPage}</Button> : null
  const crumbs = [{ label: C.tests, url: surfaceUrls.home(surface.adminRoute) }, { label: doc.name, url: testURL }, { label: C.results }]
  useXpStepNav(crumbs)
  return <SurfaceShell adminRoute={surface.adminRoute} title={doc.name} dynamicTitle className="xp-results-shell"
    crumbs={crumbs.map(({ label, url }) => ({ label, href: url }))}
    status={<><span className="xp-tests-kind">{TEST_PAGE.kinds[doc.kind]}</span>{!test.statusReadPending ? <StatusChip status={schedule.status} /> : null}</>}
    subtitle={<>{sentence ? <p role="status">{sentence}</p> : null}
      {!test.statusReadPending && schedule.line ? <p role="status">{schedule.line}</p> : null}{released}
      {surface.canManage ? test.preflight?.checks.filter(check => check.code === 'make-content-unsupported' && check.warning).map((check, index) =>
        <Banner key={`${check.code}/${index}`} tone="warning">{READINESS[check.code].next(check.detail, doc)}</Banner>) : null}</>}
    actions={<div className="xp-results-header-actions xp-ui-button-group">
      <Button size="sm" href={testURL}>{C.backToSetup}</Button>{editOnPage ?? pageEditor}{refresh}
      {!test.statusReadPending && available.map(item => {
        if (item.id === 'decide' || item.id === 'release-pages') return <Fragment key={item.id}>{roundActions[item.id]}</Fragment>
        if (item.id === 'delete') return <DeleteTestAction key={item.id} test={test} surface={surface} />
        return <LifecycleButton key={item.id} action={item}
        disabled={item.id === 'start' && !canStartTest(test)}
        reason={item.id === 'start' ? startReason : item.unavailable} showReason={item.id !== 'start'}
        onClick={() => setSelected(item)} />
      })}</div>}>
    {test.errors._section ? <Banner tone="error">{test.errors._section}</Banner> : null}
    <ReadinessReadStatus test={test} messageInBlockerList={setup && !!test.preflight && !test.preflightError} />
    {setup ? <BlockerList steps={blockers} /> : null}
    {!test.statusReadPending && setup && hasBrowserWritablePrimary(test.preflight, doc.metrics?.primary)
      ? <Banner tone="warning">{METRICS_COPY.browserWritablePrimary}</Banner> : null}
    {children}
    {selected ? <LifecycleDialog test={test} surface={surface} action={selected} onClose={() => setSelected(null)} /> : null}
  </SurfaceShell>
}

export function ReaderResultsShell({ surface, children, data }: { surface: SectionProps['surface']; children: ReactNode; data?: ResultsResponse }) {
  // CORE-48 sends a missing name as an empty string.
  const title = data?.experiment?.name?.trim() || C.test
  const phase = data?.phases.at(-1)
  const doc = data?.experiment ? { status: data.experiment.status, startedAt: phase?.startedAt,
    schedule: phase?.schedule, analysis: { plannedDurationDays: phase?.plannedDurationDays } } : undefined
  const now = useScheduleClock(doc ? [doc] : [], surface.timeZone)
  const schedule = doc ? scheduleStatus(doc, now, phase, surface.timeZone) : undefined
  const crumbs = [{ label: C.tests, url: surface.canManage ? surfaceUrls.home(surface.adminRoute) : undefined }, { label: title }, { label: C.results }]
  useXpStepNav(crumbs)
  return <SurfaceShell adminRoute={surface.adminRoute} title={title} dynamicTitle={Boolean(data?.experiment?.name?.trim())} className="xp-results-shell"
    crumbs={crumbs.map(({ label, url }) => ({ label, href: url }))}
    status={schedule ? <StatusChip status={schedule.status} /> : undefined}
    subtitle={schedule?.line ? <p role="status">{schedule.line}</p> : undefined}>{children}</SurfaceShell>
}
