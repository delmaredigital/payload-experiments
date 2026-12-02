'use client'
import { canStartTest, hasBrowserWritablePrimary, readyToStart } from '../../../testSurface/readinessRead.js'
import { BlockerList } from '../../../testSurface/surface/readiness/BlockerList.js'
import { ReadinessReadStatus } from '../../../testSurface/surface/readiness/SaveStatus.js'
import { surfaceUrls } from '../../../testSurface/surfaceUrls.js'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { formatAdminURL } from 'payload/shared'
import type { ResultsResponse } from '../../../types/endpoints.js'
import type { SectionProps } from '../../../testSurface/surface/contracts.js'
import { SurfaceShell } from '../SurfaceShell.js'
import { Button } from '../../../ui/Button.js'
import { Banner, StatusChip } from '../../../ui/Feedback.js'
import { createApi } from '../../../testSurface/api.js'
import { availableActions, actionGroupLabel } from '../../../testSurface/actions/actions.model.js'
import type { ActionDecision, ExperimentAction } from '../../../testSurface/actions/actions.model.js'
import { LifecycleButton, LifecycleDialog } from '../../../testSurface/actions/LifecycleAction.js'
import { DeleteTestAction } from '../../../testSurface/surface/test/DeleteTest.js'
import { READINESS, daysRemaining, displayDate, blockingSteps, pageReadinessContext } from '../../../testSurface/surface/readiness/readiness.model.js'
import { READINESS_COPY as R, runningCopy, stoppedCopy, decidedCopy } from '../../../testSurface/copy/readiness.js'
import { RESULTS_COPY as C } from '../../../testSurface/copy/results.js'
import { METRICS_COPY } from '../../../testSurface/copy/metrics.js'
import { TEST_PAGE } from '../../../testSurface/copy/testPage.js'
import type { ResultsPageParts } from '../../../testSurface/surface/results/ResultsBody.js'

export function ResultsHeader({ test, surface, resultsVersion, children, actions, released }: SectionProps & ResultsPageParts) {
  const doc = test.doc!
  const [selected, setSelected] = useState<ExperimentAction | null>(null)
  const [audience, setAudience] = useState<{ phase?: number; people: number }>()
  const people = audience?.phase === doc.phase ? audience?.people ?? null : null
  useEffect(() => {
    let active = true
    if (surface.canReadResults && doc.status === 'running') {
      void createApi(surface.apiRoute).summary([doc.id]).then(result => {
        const count = result.ok ? result.data?.[doc.id]?.exposures : undefined
        if (active && typeof count === 'number' && Number.isFinite(count)) setAudience({ phase: doc.phase, people: count })
      }).catch(() => { /* Retain the last successful summary while refreshing. */ })
    }
    return () => { active = false }
  }, [doc.id, doc.status, doc.phase, surface.apiRoute, surface.canReadResults, resultsVersion])
  const decision = doc.decision as ActionDecision | undefined
  const winner = actionGroupLabel(decision?.winnerArm ?? 'control', doc.arms.find(item => item.key === decision?.winnerArm)?.label)
  const available = availableActions({ ...doc, decision, canManage: surface.canManage })
    .filter(action => !['decide', 'release-pages', 'delete'].includes(action.id))
  const setup = doc.status === 'draft' || doc.status === 'stopped'
  const blockers = blockingSteps(test.preflight, pageReadinessContext(doc, test.preflight, surface))
  const ready = readyToStart(test)
  const startReason = test.preflightError ?? blockers[0]?.sentence ?? (!ready ? R.checking : undefined)
  const sentence = test.statusReadPending ? R.checking : doc.status === 'running' ? runningCopy(displayDate(doc.startedAt), people, daysRemaining(doc, Date.now()))
    : doc.status === 'stopped' ? stoppedCopy(displayDate(doc.stoppedAt))
      : doc.status === 'decided' ? decidedCopy(displayDate(doc.decidedAt), winner) : doc.status === 'archived' ? R.archived : null
  const testURL = formatAdminURL({ adminRoute: surface.adminRoute, path: `/experiments/${encodeURIComponent(String(doc.id))}` })
  return <SurfaceShell adminRoute={surface.adminRoute} title={doc.name}
    crumbs={[{ label: C.tests, href: surface.canManage ? surfaceUrls.home(surface.adminRoute) : undefined }, { label: doc.name, href: testURL }, { label: C.results }]}
    status={<><span className="xp-tests-kind">{TEST_PAGE.kinds[doc.kind]}</span>{!test.statusReadPending ? <StatusChip status={doc.status} /> : null}</>}
    subtitle={<>{sentence ? <p role="status">{sentence}</p> : null}{released}
      {surface.canManage ? test.preflight?.checks.filter(check => check.code === 'make-content-unsupported' && check.warning).map((check, index) =>
        <Banner key={`${check.code}/${index}`} tone="warning">{READINESS[check.code].next(check.detail, doc)}</Banner>) : null}</>}
    actions={<div className="xp-ui-button-group"><Button variant="quiet" href={testURL}>{C.backToSetup}</Button>
      {!test.statusReadPending && available.map(item => <LifecycleButton key={item.id} action={item}
        disabled={item.id === 'start' && !canStartTest(test)}
        reason={item.id === 'start' ? startReason : item.unavailable} showReason={item.id !== 'start'}
        onClick={() => setSelected(item)} />)}{actions}<DeleteTestAction test={test} surface={surface} /></div>}>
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
  return <SurfaceShell adminRoute={surface.adminRoute} title={title}
    crumbs={[{ label: C.tests, href: surface.canManage ? surfaceUrls.home(surface.adminRoute) : undefined }, { label: title }, { label: C.results }]}>{children}</SurfaceShell>
}
