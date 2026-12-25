'use client'
import { COHORT_EDITOR } from '../../copy/cohorts.js'
import { theme } from '../../theme.js'

import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '../../../ui/Button.js'
import { Select } from '../../../ui/Inputs.js'
import type { DocId } from '../../../types/contracts.js'
import type { PreflightResult, ResultsResponse } from '../../../types/endpoints.js'
import type { SurfaceProps } from '../contracts.js'
import { RESULTS_COPY as C, percentileCapHelp, revenueCapHelp } from '../../copy/results.js'
import { relativeTime } from '../../format/date.js'
import { roundProgress } from '../../format/roundProgress.js'
import { useDateFormatter } from '../../format/useDateFormatter.js'
import { TEST_PAGE } from '../../copy/testPage.js'
import { LifecycleButton } from '../../actions/LifecycleAction.js'
import { percentileTail } from '../../copy/metrics.js'
import { API_MESSAGES } from '../../copy/common.js'
import { armLabel } from '../../labels.js'
import { PreviewLinks } from '../../PreviewLinks.js'
import { actionablePreviewPages } from '../../previewLinks.model.js'
import { VerdictHero } from '../../results/VerdictHero.js'
import { StatTile } from '../../results/StatTile.js'
import { DataTable, Swatch } from '../../results/DataTable.js'
import { formatCurrency, formatPercent } from '../../results/format.js'
import { DataQualityPanel } from '../../results/DataQualityPanel.js'
import { CiChart } from '../../results/CiChart.js'
import { armRows, collectingLine, dataQuality, defaultRound, powerLine, qualityNotes, rolloutLine, roundOptions, runningPlanLine, verdictCard } from '../../results/results.model.js'
import { hasMissingRolloutWinner } from '../../results/snapshot.js'
import { recommendation } from './recommendation.model.js'
import { useResults } from './useResults.js'
import { ResultsSkeleton } from './ResultsSkeleton.js'
import { DecideDialog } from '../../actions/DecideDialog.js'
import { Banner } from '../../../ui/Banner.js'
import { displayStatus } from '../../labels.js'
import { useScheduleClock } from '../../format/useScheduleClock.js'
import { availableActions, type ActionDecision, type ActionId } from '../../actions/actions.model.js'
import { PagesReleased, ReleasePagesDialog } from './ReleasePages.js'
import { usePlacementLabels } from '../../placements/usePlacementLabels.js'
import { notifyTestDocument } from '../watchTestDocument.js'
import type { RefreshMode } from '../../../results/verdictWording.js'
import { resultsAreFinal } from '../../../results/lateBeacons.js'

export type ResultsPageParts = { children: ReactNode; roundActions: Partial<Record<ActionId, ReactNode>>; editOnPage: ReactNode; released: ReactNode; data?: ResultsResponse
  /** Opens Release pages from the page header's menu; undefined when it is not available. */
  releasePages?: () => void }
type DecisionRound = { phase: number; arms?: import('../../../types/endpoints.js').PhaseSummary['arms'] }
type ResultsBodyProps = { documentVersion?: string; liveDocument?: import('../testDocument.model.js').TestDocument; statusReadPending?: boolean; renderPage?: (parts: ResultsPageParts) => ReactNode
  /** Frames the first load's skeleton in place of `renderPage`, so a page header and its results arrive together. */
  renderLoading?: (skeleton: ReactNode) => ReactNode; id: DocId; surface: SurfaceProps; onChanged?: (transition?: { doc?: Record<string, unknown> }) => void; onRecomputed?: () => void
  /** The page's own readiness read, so "Edit on page" and the previews are there from the first frame. */
  preflight?: PreflightResult | null }

export function ResultsBody(props: ResultsBodyProps) {
  // A different test owns an independent selection and action lifecycle.
  return <ResultsContent key={`${props.surface.apiRoute}/${props.id}`} {...props} />
}

function ResultsContent({ id, surface, onRecomputed, renderPage, renderLoading, onChanged, documentVersion, liveDocument, statusReadPending, preflight }: ResultsBodyProps) {
  const formatDate = useDateFormatter()
  const results = useResults(id, surface, { documentVersion, documentPhase: liveDocument?.phase })
  const { api, doc, round, phases, state, data } = results
  // The first load (including its hop to the default round) is one skeleton; later reloads keep what is shown.
  const [settled, setSettled] = useState(false)
  if (!settled && state !== 'loading') setSettled(true)
  const managerDoc = liveDocument ?? doc
  const manage = surface.canManage && surface.canReadResults
  const [placements, setPlacements] = useState<PreflightResult['placements'] | null>(manage ? preflight?.placements ?? null : null)
  const [checks, setChecks] = useState<PreflightResult['checks']>(manage ? preflight?.checks ?? [] : [])
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewRefresh, setPreviewRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const mounted = useRef(true)
  const [actionError, setActionError] = useState<string | null>(null)
  const [deciding, setDeciding] = useState<(DecisionRound & { results?: ResultsResponse }) | null>(null)
  const previewId = useId()
  const [releasing, setReleasing] = useState<{ phase?: number } | null>(null)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    // A refresh keeps the last placements in place, so nothing in the header or previews jumps.
    if (!manage) { setPlacements(null); setChecks([]) }
    setPreviewError(null)
    if (manage) void api.preflight(id).then(result => {
      if (!active) return
      if (result.ok && result.data) { setPlacements(result.data.placements); setChecks(result.data.checks) }
      else setPreviewError(result.ok ? API_MESSAGES.unreadable : result.message)
    })
    return () => { active = false }
  }, [api, id, manage, previewRefresh])

  async function recompute() {
    if (!manage || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setActionError(null)
    try {
      const result = await api.recompute(id)
      if (!mounted.current) return
      if (result.ok) {
        results.reload()
        onRecomputed?.()
      }
      else setActionError(result.message)
      onChanged?.()
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const phase = phases.find(phase => phase.phase === round)
  const snapshot = data?.snapshot
  const newestRound = defaultRound({ phases, status: 'running' })
  const latestPhase = phases.find(phase => phase.phase === newestRound)
  const decision = data?.decision ?? doc?.decision
  const status = managerDoc?.status ?? data?.experiment?.status ?? (data?.decision ? 'decided' : latestPhase?.phaseKind === 'test' && latestPhase.endedAt === null ? 'running' : 'stopped')
  const startedAt = liveDocument?.startedAt ?? latestPhase?.startedAt
  const now = useScheduleClock([{ status, startedAt, schedule: liveDocument?.schedule ?? latestPhase?.schedule }], surface.timeZone)
  const currentStatus = displayStatus({ status, startedAt }, now)
  // ADM-06b: an older round never inherits the live test's running status.
  // A scheduled test has no results and no round to pick yet, only a plain line.
  const notStarted = currentStatus === 'scheduled' && !statusReadPending
  // A re-scheduled test keeps its ended rounds viewable, so the picker stays when one exists.
  const earlierRound = phases.some(item => item.endedAt != null)
  const lineStatus = !statusReadPending && currentStatus === 'running' && round === newestRound ? 'running' : 'stopped'
  const isDecidedTestRound = status === 'decided' && phase?.phaseKind === 'test' && decision?.phase === round
  const showingDecision = isDecidedTestRound && Boolean(data?.decisionSnapshot)
  const shown = showingDecision ? data!.decisionSnapshot! : snapshot
  const winner = phase?.arms.find(arm => arm.key === decision?.winnerArm)?.label ?? armLabel(decision?.winnerArm ?? 'control')
  const control = phase?.arms.find(arm => arm.kind === 'control')
    ?? phases.find(item => item.phase === decision?.phase)?.arms.find(arm => arm.kind === 'control')
  const planned = phase?.plannedDurationDays ?? (phase?.phaseKind === 'test' && lineStatus === 'running' ? managerDoc?.analysis?.plannedDurationDays : undefined)
  const progress = roundProgress(phase?.startedAt ?? shown?.window.from, planned,
    lineStatus === 'running' || status === 'paused' && round === newestRound ? now : Date.parse(shown?.window.to ?? ''), undefined, phase)
  const planLine = shown && lineStatus === 'running' ? runningPlanLine(shown, progress, formatDate) : null
  // A round that is over no longer "collects data", even before the next results run.
  const roundEnded = phase?.endedAt != null || (round === newestRound && ['stopped', 'decided', 'archived'].includes(status))
  // Refresh results is offered only while the results can still change: an ended round keeps taking late
  // beacons for the grace after its end, then the next results run freezes it (resultsAreFinal).
  const finalResults = roundEnded && resultsAreFinal(phase?.endedAt, snapshot?.computedAt)
  // The unavailable result's next step names a refresh only where the Refresh results button is.
  const canRefresh = manage && !showingDecision && currentStatus !== 'scheduled' && !finalResults
  const refreshMode: RefreshMode = canRefresh ? 'here' : manage || showingDecision ? 'developer' : 'ask'
  const card = shown ? verdictCard({
    snapshot: shown, decisionSnapshot: data?.decisionSnapshot, isDecidedTestRound, winnerLabel: winner,
    controlLabel: control?.label, keepRunningAction: planLine, ended: roundEnded, refresh: refreshMode,
    groups: phase?.arms.map(arm => ({ arm: arm.key, label: arm.label, kind: arm.kind })),
  }) : null
  const placementLabels = usePlacementLabels({
    details: shown?.health?.filter(item => item.code === 'placement-unchecked').map(item => item.detail) ?? [],
    apiRoute: surface.apiRoute, adminRoute: surface.adminRoute, canManage: manage, collectionTitles: surface.collectionTitles,
  })
  const context = { status, phase, inLayer: doc?.layer != null, layerSlices: doc?.layerSlices, allocation: doc?.allocation, placementLabels, refresh: refreshMode, ended: roundEnded }
  // A late browser-activity warning can reach the same round after a decision.
  const lateHealth = showingDecision && snapshot && shown && snapshot.phase === shown.phase
    ? snapshot.health?.filter(item => (item.code === 'rapid-browser-events' || item.code === 'paused-share' || item.code === 'schedule-population')
      && !shown.health?.some(existing => item.code === existing.code)) ?? [] : []
  const qualitySnapshot = shown && lateHealth.length ? { ...shown, health: [...(shown.health ?? []), ...lateHealth] } : shown
  const qualityItems = phase && qualitySnapshot ? dataQuality(qualitySnapshot, context) : []
  const primary = phase?.metrics.find(metric => metric.role === 'primary')
  // The endpoint decides the current round; historical rounds are read-only.
  const lifecycle = managerDoc || data ? availableActions({ ...managerDoc, status, startedAt, now, kind: managerDoc?.kind ?? 'block', decision: managerDoc?.decision as ActionDecision,
    canManage: surface.canManage, canReadResults: surface.canReadResults }) : []
  const decisionRound = phase?.phaseKind === 'test' && round === newestRound && (liveDocument?.phase == null || liveDocument.phase === round)
    ? phase : !phases.length && liveDocument?.phase != null ? { phase: liveDocument.phase } : null
  const canRelease = lifecycle.some(action => action.id === 'release-pages')
  function refreshDocument(transition?: { doc?: Record<string, unknown> }) {
    if (transition && !onChanged) notifyTestDocument(surface.apiRoute, id)
    results.reload()
    onChanged?.(transition)
  }
  const roundActions: ResultsPageParts['roundActions'] = {}
  // While a status change is being read, the actions stay in place but disabled, so the header does not move.
  for (const action of lifecycle) {
    if (action.id === 'decide' && (decisionRound || state !== 'loading')) roundActions.decide = <LifecycleButton key={action.id} action={action}
      reason={decisionRound ? undefined : C.previousRound} disabled={busy || !!releasing || statusReadPending} onClick={() => {
        if (statusReadPending) return
        if (decisionRound) setDeciding({ ...decisionRound, results: data && round === decisionRound.phase && 'arms' in decisionRound && (state === 'ready' || state === 'empty') ? data : undefined })
      }} />
    if (action.id === 'release-pages') roundActions['release-pages'] = <LifecycleButton key={action.id} action={action}
      disabled={busy || !!deciding || statusReadPending} onClick={openReleasePages} />
  }
  function openReleasePages() {
    if (busy || deciding || statusReadPending) return
    setActionError(null)
    setReleasing({ phase: managerDoc?.phase })
  }
  const pages = manage && placements ? actionablePreviewPages(placements, doc?.flagPoint) : []
  const editorUrls = [...new Set(pages.flatMap(page => page.editorUrl ? [page.editorUrl] : []))]
  const editOnPage = editorUrls.length ? <Button size="sm" href={editorUrls.length === 1 ? editorUrls[0]! : `#${previewId}`}>{TEST_PAGE.editOnPage}</Button> : null
  // A decided round displays the frozen snapshot used for the decision.
  const refresh = canRefresh ? <div className="xp-results-refresh">
    <Button size="sm" busy={busy} disabled={!!deciding || !!releasing} onClick={() => { void recompute() }}>{busy ? C.recomputing : C.recompute}</Button>
    {snapshot?.computedAt ? <span className="xp-ui-help">{C.updated(relativeTime(snapshot.computedAt, undefined, formatDate))}</span> : null}
  </div> : null
  // Release details come only from the manager's own document, never the results response.
  const releaseDecision = managerDoc?.decision as ActionDecision | undefined
  const released = manage && releaseDecision?.pagesReleasedAt ? <PagesReleased decision={releaseDecision} apiRoute={surface.apiRoute} userId={surface.userId} userCollection={surface.userCollection} /> : null
  const meta = <><div className="xp-round-meta">
    {phases.length > 0 ? <Select id="xp-results-round" label={C.round} disabled={!!deciding || !!releasing} value={round ?? ''} onChange={event => results.setRound(Number(event.target.value))}>
      {roundOptions(phases).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select> : null}{showingDecision ? <span className="xp-results-as-of">{C.asOfDecision(formatDate(data!.decisionSnapshot!.computedAt))}</span> : null}
    </div>{refresh}</>
  const participation = phase?.cohortSummaries?.length ? <section aria-label={COHORT_EDITOR.whoTookPart} className="xp-results-block">
    <h2>{COHORT_EDITOR.whoTookPart}</h2>
    <ul>{phase.cohortSummaries.map((line, index) => <li key={index}>{line}</li>)}</ul>
  </section> : null
  const leader = shown?.verdict.recommendedArm
  const leadingComparison = shown?.metrics.find(metric => metric.role === 'primary')?.comparisons.find(item => item.arm === leader)
  const chance = shown?.method === 'bayesian' && !['collecting', 'rollout-collecting'].includes(shown.verdict.code)
    ? leadingComparison?.chanceToWin : undefined
  // The plain line is for the upcoming round only; an ended round picked while it loads uses the usual frame.
  const upcomingShown = notStarted && !(phase && shown) && (phase == null || phase.endedAt == null)
  const content = <div className="xp-results" style={{ color: theme.color.text }}>
    {actionError ? <Banner tone="error">{actionError}</Banner> : null}
    {!renderPage ? <><div className="xp-ui-button-group">{editOnPage}{Object.values(roundActions)}</div>{released}</> : null}
    {/* A reload keeps the shown results in place, so the notice is for screen readers only (no shift). */}
    {state === 'loading' && phase && shown ? <p role="status" className="xp-ui-sr-only">{C.refreshing}</p>
      : state === 'forbidden' ? <p role="alert">{C.forbidden}</p>
      : state === 'missing' ? <p role="alert">{results.error}</p>
      : state === 'error' ? <><p role="alert">{results.error}</p><Button onClick={results.reload}>{C.retry}</Button></>
      : null}
    {upcomingShown ? <>{earlierRound ? meta : null}<p>{C.notStarted}</p></> : phase && shown ? <>
      <VerdictHero model={card!} meta={meta} recommendation={recommendation({ snapshot: shown, phase, status: lineStatus, isDecidedTestRound, refresh: refreshMode })}
        power={powerLine({ snapshot: shown, phaseKind: phase.phaseKind, status: lineStatus }, planLine)}
        collecting={collectingLine({ snapshot: shown, phaseKind: phase.phaseKind, status: lineStatus }, context)}
        sinceShipping={rolloutLine(shown, phase, phases, decision ?? undefined)} />
      {participation}
      {/* People and days are already in the page header; the chance to win is not. */}
      {shown.method === 'bayesian' ? <div className="xp-stat-tiles">
        <StatTile label={C.chanceToWin} value={formatPercent(chance)} detail={chance != null && leader ? <><Swatch arm={leader} />{phase.arms.find(arm => arm.key === leader)?.label ?? armLabel(leader)}</> : undefined} />
      </div> : null}
      {phase.metrics.filter(metric => metric.role === 'primary').map(metric => <MetricTable key={metric.metricId} metric={metric} snapshot={shown} phase={phase} leader={leader} />)}
      {primary ? <details className="xp-results-panel xp-chart-details"><summary>{C.chart}</summary>
        <CiChart series={data?.series} metricId={primary.metricId} metricName={primary.name} phase={phase} contentChanges={shown.contentChanges} />
      </details> : null}
      {shown.goalFairnessNotice ? <p>{shown.goalFairnessNotice}</p> : null}
      {qualityItems.length > 0 || !hasMissingRolloutWinner(shown)
        ? <DataQualityPanel problem={shown.verdict.code === 'data-problem'} items={qualityItems}
          notes={qualityNotes({ method: manage ? shown.method : undefined, clickGoal: primary?.clickGoal, browserWritable: primary?.browserWritable, ended: roundEnded })} /> : null}
      {(['guardrail', 'secondary'] as const).map(role => phase.metrics.filter(metric => metric.role === role).map(metric =>
        <MetricTable key={metric.metricId} metric={metric} snapshot={shown} phase={phase} running={!roundEnded} />))}
    </> : <>{meta}{state === 'loading' ? <ResultsSkeleton meta={false} /> : <>{participation}{state === 'empty' || state === 'ready' ? <p>{C.empty}</p> : null}</>}</>}
    {placements && pages.length > 0 && (editorUrls.length !== 1 || pages.some(page => page.url)) ? <section id={previewId} className="xp-results-block"><div className="xp-results-block-head"><h2>{C.previews}</h2></div><PreviewLinks showEditLinks={editorUrls.length !== 1 || !renderPage} apiRoute={surface.apiRoute} experimentId={id} flagPoint={doc?.flagPoint} placements={placements} arms={doc?.arms ?? []} /></section> : null}
    {manage && previewError ? <><p role="alert">{previewError}</p><Button onClick={() => setPreviewRefresh(value => value + 1)}>{C.retryPreview}</Button></> : null}
    {releasing ? <ReleasePagesDialog id={id} name={managerDoc?.name} disabled={statusReadPending || !canRelease || managerDoc?.phase !== releasing.phase} phase={releasing.phase} apiRoute={surface.apiRoute} onClose={() => setReleasing(null)}
      onRefusal={status => { if ([401, 403, 404, 409, 422].includes(status)) refreshDocument() }} onSuccess={doc => refreshDocument({ doc })} /> : null}
  </div>
  if (!settled && !notStarted) {
    // Shaped like the card that loads: only a running test's card has the plan line.
    const skeleton = <ResultsSkeleton lines={managerDoc && currentStatus !== 'running' ? 1 : 2} />
    return <div className="xp-test-surface">{renderLoading ? renderLoading(skeleton) : skeleton}</div>
  }
  return <div className="xp-test-surface">
    {renderPage ? renderPage({ children: content, roundActions, editOnPage, released, data, releasePages: roundActions['release-pages'] ? openReleasePages : undefined }) : content}
    {deciding && manage ? <DecideDialog apiRoute={surface.apiRoute} id={id} name={managerDoc?.name ?? data?.experiment?.name} phase={deciding.phase} arms={deciding.arms} results={deciding.results} checks={checks}
      pending={statusReadPending} unavailable={!lifecycle.some(action => action.id === 'decide') || liveDocument?.phase != null && liveDocument.phase !== deciding.phase}
      onClose={() => setDeciding(null)} onRefusal={() => refreshDocument()} onSuccess={onChanged ? doc => { setDeciding(null); refreshDocument({ doc }) } : undefined} /> : null}
  </div>
}

function MetricTable({ metric, snapshot, phase, leader, running = false }: {
  metric: import('../../../types/endpoints.js').PhaseSummary['metrics'][number]
  snapshot: import('../../../types/snapshot.js').Snapshot
  phase: import('../../../types/endpoints.js').PhaseSummary
  leader?: string | null
  /** Too little data is normal while the round runs, so it gets no badge then. */
  running?: boolean
}) {
  const rows = armRows({ snapshot, phase, metricId: metric.metricId })
  const guardrail = snapshot.guardrails.find(item => item.metricId === metric.metricId)
  const notices = [...new Set(rows.map(row => row.capped.notice).filter(Boolean))]
  if (metric.kind === 'revenue' && !notices.length) {
    const cap = snapshot.params.caps[metric.metricId]
    if (cap?.resolvedCap === null || (!cap && metric.capNotice === 'no-history')) notices.push(C.noCap)
    else if (cap?.type === 'percentile') notices.push(percentileCapHelp(percentileTail(cap.value)))
    else {
      const threshold = cap?.value ?? metric.resolvedCap
      if (threshold != null) notices.push(revenueCapHelp(formatCurrency(threshold)))
    }
  }
  return <section className="xp-results-block"><div className="xp-results-block-head">
    <h2>{C[metric.role]}</h2><div className="xp-results-block-meta">{metric.name}
      {/* Badges are for exceptions: a guardrail that is fine, or still filling up while the round runs, says nothing extra. */}
      {metric.role === 'guardrail' && guardrail && guardrail.status !== 'ok' && !(running && guardrail.status === 'insufficient') ? <span className={`xp-quality-chip xp-quality-chip--${guardrail.status === 'failing' ? 'problem' : 'watch'}`}>{C.guardrails[guardrail.status]}</span> : null}
    </div></div>
    <DataTable caption={metric.name} method={snapshot.method} metricKind={metric.kind} rows={rows} primary={metric.role === 'primary'} leader={leader} />
    {notices.map(notice => <p className="xp-results-cap-help" key={notice}>{notice}</p>)}
  </section>
}
