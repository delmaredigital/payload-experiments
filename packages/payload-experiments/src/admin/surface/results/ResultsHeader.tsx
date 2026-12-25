'use client'
import { canStartTest, readyToStart } from '../../../testSurface/readinessRead.js'
import { BlockerList } from '../../../testSurface/surface/readiness/BlockerList.js'
import { ReadinessReadStatus } from '../../../testSurface/surface/readiness/SaveStatus.js'
import { surfaceUrls } from '../../../testSurface/surfaceUrls.js'
import { useEffect, useState } from 'react'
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
import { DeleteTest } from '../../../testSurface/surface/test/DeleteTest.js'
import { RowMenu } from '../TestRowMenu.js'
import { actionsForTest } from '../../../testSurface/copy/actions.js'
import { READINESS, testProgress, displayDate, blockingSteps, pageReadinessContext } from '../../../testSurface/surface/readiness/readiness.model.js'
import type { SummaryResponse } from '../../../types/endpoints.js'
import { READINESS_COPY as R, runningCopy, stoppedCopy, decidedCopy } from '../../../testSurface/copy/readiness.js'
import { useScheduleClock } from '../../../testSurface/format/useScheduleClock.js'
import { scheduleStatus } from '../../../testSurface/format/scheduleStatus.js'
import { useDateFormatter } from '../../../testSurface/format/useDateFormatter.js'
import { RESULTS_COPY as C } from '../../../testSurface/copy/results.js'
import { TEST_PAGE } from '../../../testSurface/copy/testPage.js'
import type { ResultsPageParts } from '../../../testSurface/surface/results/ResultsBody.js'
import { ResultsSkeleton } from '../../../testSurface/surface/results/ResultsSkeleton.js'
import { SkeletonBar } from '../../../ui/Skeleton.js'

export function ResultsHeader({ test, surface, resultsVersion, children, roundActions, editOnPage, released, releasePages }: SectionProps & ResultsPageParts) {
  const formatDate = useDateFormatter()
  const doc = test.doc!
  const [selected, setSelected] = useState<ExperimentAction | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [audience, setAudience] = useState<{ phase?: number; summary: SummaryResponse[string] }>()
  // The round whose people count could not be read; the line then goes on without it.
  const [audienceFailed, setAudienceFailed] = useState<{ phase?: number }>()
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
        if (!active) return
        if (next && Number.isFinite(next.exposures)) setAudience({ phase: doc.phase, summary: next })
        else setAudienceFailed({ phase: doc.phase })
      }).catch(() => { if (active) setAudienceFailed({ phase: doc.phase }) /* Retain the last successful summary while refreshing. */ })
    }
    return () => { active = false }
  }, [doc.id, schedule.status, doc.phase, surface.apiRoute, surface.canReadResults, resultsVersion])
  const decision = doc.decision as ActionDecision | undefined
  const winner = actionGroupLabel(decision?.winnerArm ?? 'control', doc.arms.find(item => item.key === decision?.winnerArm)?.label)
  const available = availableActions({ ...doc, decision, now, timeZone: surface.timeZone, canManage: surface.canManage, canReadResults: surface.canReadResults })
  const setup = doc.status === 'draft' || doc.status === 'stopped'
  // One visible action, the one this page exists for; everything else is in the "…" menu.
  // An archived page test's remaining job is Release pages, so it stays visible there.
  const main = available.find(item => item.id === 'decide') ?? available.find(item => item.tone === 'primary')
    ?? (releasePages ? available.find(item => item.id === 'release-pages') : undefined)
  const blockers = blockingSteps(test.preflight, pageReadinessContext(doc, test.preflight, surface))
  const ready = readyToStart(test)
  const startReason = test.preflightError ?? blockers[0]?.sentence ?? (!ready ? R.checking : undefined)
  // Release pages opens the body's dialog, so it is listed only when the body offers it.
  const menu = available.filter(item => item !== main && (item.id !== 'release-pages' || releasePages)).map(item => item.id === 'start' && !canStartTest(test)
    ? { ...item, unavailable: startReason ?? R.checking } : item)
  // The running line waits for its people count, holding its place, so the words do not shift when it arrives.
  const audiencePending = Boolean(progress) && surface.canReadResults && !summary && !(audienceFailed && audienceFailed.phase === doc.phase) && !test.statusReadPending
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
    status={<HeaderStatus kind={TEST_PAGE.kinds[doc.kind]}>{!test.statusReadPending ? <StatusChip status={schedule.status} /> : null}</HeaderStatus>}
    subtitle={<>{audiencePending ? <p><SkeletonBar size="small" width="min(20rem, 70vw)" /></p> : sentence ? <p role="status">{sentence}</p> : null}
      {!test.statusReadPending && schedule.line ? <p role="status">{schedule.line}</p> : null}{released}
      {surface.canManage ? test.preflight?.checks.filter(check => check.code === 'make-content-unsupported' && check.warning).map((check, index) =>
        <Banner key={`${check.code}/${index}`} tone="warning">{READINESS[check.code].next(check.detail, doc)}</Banner>) : null}</>}
    actions={<div className="xp-results-header-actions xp-ui-button-group">
      {editOnPage ?? pageEditor}
      {/* While a status change is read, the action and the menu stay in place, disabled, so the header does not move. */}
      {main ? main.id === 'decide' || main.id === 'release-pages' ? roundActions[main.id]
        : <LifecycleButton action={main} disabled={test.statusReadPending || main.id === 'start' && !canStartTest(test)}
          reason={main.id === 'start' ? startReason : main.unavailable} showReason={main.id !== 'start'} onClick={() => { if (!test.statusReadPending) setSelected(main) }} /> : null}
      {menu.length ? <RowMenu label={actionsForTest(doc.name)} actions={menu} disabled={test.statusReadPending} onSelect={action => {
        if (action.id === 'delete') setDeleting(true)
        else if (action.id === 'release-pages') releasePages?.()
        else setSelected(action)
      }} /> : null}</div>}>
    {test.errors._section ? <Banner tone="error">{test.errors._section}</Banner> : null}
    <ReadinessReadStatus test={test} messageInBlockerList={setup && !!test.preflight && !test.preflightError} />
    {setup ? <BlockerList steps={blockers} /> : null}
    {children}
    {selected ? <LifecycleDialog test={test} surface={surface} action={selected} onClose={() => setSelected(null)} /> : null}
    {deleting ? <DeleteTest fromMenu key={doc.id} test={doc} canManage={surface.canManage} statusReadPending={test.statusReadPending}
      apiRoute={surface.apiRoute} contentLocale={surface.contentLocale} onStatusChanged={() => { void test.reload() }}
      onDialogChange={open => { if (!open) setDeleting(false) }}
      onDeleted={outcome => window.location.assign(surfaceUrls.home(surface.adminRoute, { deleted: outcome }))} /> : null}
  </SurfaceShell>
}

/** The kind and status as plain gray text ("Page block · Running"); only Paused and Needs attention
 * keep their badge. The separator is decoration, so screen readers skip it. */
function HeaderStatus({ kind, children }: { kind?: string; children?: ReactNode }) {
  return <span className="xp-results-status">
    {kind ? <span className="xp-tests-kind">{kind}</span> : null}
    {kind && children ? <span className="xp-results-status-separator" aria-hidden="true">·</span> : null}
    {children}
  </span>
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
    status={schedule ? <HeaderStatus><StatusChip status={schedule.status} /></HeaderStatus> : undefined}
    subtitle={schedule?.line ? <p role="status">{schedule.line}</p> : undefined}>{children}</SurfaceShell>
}

/**
 * The results page while the test and its results load: one skeleton for the header (title, status line,
 * the main action and the "…" menu) and the body, so nothing arrives in two steps.
 */
export function ResultsLoadingPage({ surface, children = <ResultsSkeleton /> }: { surface: SectionProps['surface']; children?: ReactNode }) {
  const tests = { label: C.tests, url: surface.canManage ? surfaceUrls.home(surface.adminRoute) : undefined }
  useXpStepNav([tests, { label: C.results }])
  return <SurfaceShell adminRoute={surface.adminRoute} loading className="xp-results-shell"
    crumbs={[{ label: tests.label, href: tests.url }, { label: '', loading: true }, { label: C.results }]}
    subtitle={<SkeletonBar size="small" width="min(20rem, 70vw)" />}
    actions={surface.canManage ? <div className="xp-results-header-actions xp-ui-button-group">
      <SkeletonBar size="field" width="5.5rem" /><SkeletonBar size="button" width="36px" /></div> : undefined}>{children}</SurfaceShell>
}
