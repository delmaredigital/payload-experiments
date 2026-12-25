'use client'
import { DeleteTestAction } from './DeleteTest.js'
import { useEffect, useState, useRef, type ReactNode } from 'react'
import type { DocId } from '../../../types/contracts.js'
import type { SurfaceProps, TestDocApi } from '../contracts.js'
import { useTestDocument } from '../useTestDocument.js'
import type { ReadinessRead } from '../../readinessRead.js'
import { API_MESSAGES } from '../../copy/common.js'
import { TEST_PAGE as C, pageLockNote } from '../../copy/testPage.js'
import { pageBlockParts } from '../pageBlock/parts.js'
import { settingParts } from '../setting/parts.js'
import { pageParts } from './pageParts.js'
import { sectionLockNotice } from '../../lockedNotice.model.js'
import { Section } from './Section.js'
import { Hypothesis, TestName } from './fields.js'
import { VersionsSection } from './VersionsSection.js'
import { GoalSection } from './GoalSection.js'
import { TargetingSection } from './TargetingSection.js'
import { LengthSection } from './LengthSection.js'
import { ScheduleSection } from './ScheduleSection.js'
import { AdvancedSection } from './AdvancedSection.js'
import { Button } from '../../../ui/Button.js'
import { Banner } from '../../../ui/Feedback.js'
import { Rail } from './Rail.js'
import { TestSkeleton } from './TestSkeleton.js'
import { ReadinessBar } from './ReadinessBar.js'
import { ResultsBody } from '../results/ResultsBody.js'
import type { TestDocument } from '../testDocument.model.js'
import type { PreflightResult } from '../../../types/endpoints.js'
import { usePlacementNotice } from '../../../puck/editor/usePlacementNotice.js'
import { subscribePlacements, cachedPreflight, cachedReadinessRead, placementsPending, placementsBlocking, placementReadError } from '../../../puck/editor/placementsCache.js'
import { currentPuckDocument } from '../../../puck/editor/editor.model.js'
import { editorPlacementMessage, editorPreflight } from '../editorPlacement.js'
import { useScheduleClock } from '../../format/useScheduleClock.js'
import './testPage.css'

export function TestSurface({ id, surface, onTitleChange, renderFrame, embedded = false, onDocument, onPreflight, requestPreflight }: {
  id: DocId; surface: SurfaceProps; onTitleChange?: (title: string) => void; embedded?: boolean
  renderFrame?: (content: { test: TestDocApi; children: ReactNode }) => ReactNode
  onDocument?: (doc: TestDocument) => void; onPreflight?: (preflight: PreflightResult) => void; requestPreflight?: (signal: AbortSignal, supersede?: boolean) => Promise<Response>
}) {
  const [barHeight, setBarHeight] = useState<number>()
  const documentState = useTestDocument(id, { apiRoute: surface.apiRoute, contentLocale: surface.contentLocale, enabled: surface.canManage, onDocument, onPreflight, requestPreflight })
  // The setup fields unlock their running-round edits at the scheduled start.
  useScheduleClock(documentState.doc ? [documentState.doc] : [], surface.timeZone)
  const [placementRead, setPlacementRead] = useState<{ key: string; preflight?: PreflightResult; pending: boolean; blocking: boolean; error?: string; read?: ReadinessRead }>()
  const placementKey = JSON.stringify([surface.apiRoute, String(id), ...(surface.contentLocale ? [surface.contentLocale] : [])])
  const watching = embedded && surface.canManage && documentState.loadState === 'ready'
  useEffect(() => {
    if (!embedded || !surface.canManage) return
    return subscribePlacements(surface.apiRoute, id, () => setPlacementRead({ key: placementKey,
      preflight: cachedPreflight(surface.apiRoute, id, surface.contentLocale), read: cachedReadinessRead(surface.apiRoute, id, surface.contentLocale), pending: placementsPending(surface.apiRoute, id, surface.contentLocale), blocking: placementsBlocking(surface.apiRoute, id, surface.contentLocale), error: placementReadError(surface.apiRoute, id, surface.contentLocale) }), surface.contentLocale)
  }, [surface.apiRoute, id, embedded, surface.canManage, placementKey, surface.contentLocale])
  const currentRead = documentState.loadState === 'ready' && placementRead?.key === placementKey ? placementRead : undefined
  const answer = currentRead?.pending ? undefined : currentRead?.read
  const { syncDocument } = documentState
  useEffect(() => { syncDocument?.(answer) }, [answer, syncDocument])
  const preflight = currentRead ? currentRead.preflight ?? (currentRead.pending && !currentRead.error ? documentState.preflight : null) : documentState.preflight
  const sharedDocument = currentRead ? { ...documentState, preflight, preflightRead: currentRead.read,
    preflightPending: currentRead.pending || documentState.preflightPending,
    preflightError: !preflight ? currentRead.read?.message ?? null : null } : documentState
  const placementFailed = preflight?.checks.some(check => !check.ok && check.code === 'no-placements' && check.detail !== undefined)
  const lastPlacements = useRef<{ key: string; value: PreflightResult['placements'] } | undefined>(undefined)
  if (preflight?.placements && !placementFailed) lastPlacements.current = { key: placementKey, value: preflight.placements }
  const placements = !placementFailed && !sharedDocument.preflightError && lastPlacements.current?.key === placementKey ? lastPlacements.current.value : undefined
  const editorDocument = embedded ? currentPuckDocument(window.location.pathname, surface.adminRoute, placements) : undefined
  const editorPage = editorDocument ? { ...editorDocument, versionContent: surface.editorPage?.versionContent } : surface.editorPage
  const message = editorPlacementMessage(placements, editorPage, documentState.doc?.status)
  surface = { ...surface, editorPage, editorPlacementMessage: message }
  usePlacementNotice(surface.apiRoute, id, watching ? sharedDocument.preflightError ?? (placementFailed ? placementReadError(surface.apiRoute, id, surface.contentLocale) : message) : undefined, surface.contentLocale)
  const setup = documentState.doc?.status === 'draft' || documentState.doc?.status === 'stopped'
  const test = setup ? { ...sharedDocument, preflight: editorPreflight(preflight, surface) } : sharedDocument
  useEffect(() => { if (test.doc?.name) onTitleChange?.(test.doc.name) }, [test.doc?.name, onTitleChange])
  const frame = (body: ReactNode) => {
    const children = <div className="xp-test-surface">{body}</div>
    return renderFrame ? renderFrame({ test, children }) : children
  }
  const detachedEdits = (test.detachedDrafts ?? []).map(key => {
    const draft = test.fieldDrafts?.[key]
    return draft && !draft.saving ? <Banner key={key} tone="warning"
      action={<Button onClick={() => test.trackDraft(key, null)}>{C.discardEdit}</Button>}>
      {C.detachedEdit(draft.label)} <strong>{draft.value || C.emptyValue}</strong>
    </Banner> : null
  })
  // Results readers have no permission to load the manager-only test/preflight.
  if (!surface.canManage) return frame(<ResultsBody id={id} surface={surface} />)
  const keptDrafts = Object.entries(test.fieldDrafts ?? {}).map(([key, draft]) => <Banner key={key} tone="warning"
    action={<Button onClick={() => test.trackDraft(key, null)}>{C.discardEdit}</Button>}>
    {C.detachedEdit(draft.label)} <strong>{draft.value || C.emptyValue}</strong>
  </Banner>)
  // One loading state, in the page's shape; a message (signed out, retry) replaces it once there is one to show.
  if (isTestLoading(test)) return frame(<div className="xp-test-page xp-test-page--setup">{keptDrafts}<TestSkeleton /></div>)
  if (test.loadState !== 'ready' || !test.doc) return frame(<div className="xp-test-page" role={test.loadState === 'error' ? 'alert' : 'status'}>
    {keptDrafts}
    <p>{test.preflightRead?.kind === 'signed-out' ? API_MESSAGES.unauthenticated : test.loadState === 'forbidden' ? C.forbidden : test.loadState === 'missing' ? C.missing : test.loadState === 'error' ? C.error : C.loading}</p>
    {(test.preflightRead?.retry ?? test.loadState === 'error') ? <Button onClick={() => void test.reload()}>{C.retry}</Button> : null}
  </div>)
  const parts = test.doc.kind === 'block' ? pageBlockParts : test.doc.kind === 'page' ? pageParts : settingParts
  const lock = sectionLockNotice(test.doc.status, 'versions', test.doc.startedAt)
  const props = { test, surface }
  return frame(
    <div className="xp-test-page xp-test-page--setup" style={{ paddingBottom: embedded || barHeight === undefined ? undefined : `${barHeight}px` }}>
    <div className="xp-test-layout"><Rail test={test} /><div className="xp-test-content">
    {test.errors._section ? <Banner tone="error" action={<Button onClick={() => void test.reload({ discardDrafts: true })}>{C.reload}</Button>}>{test.errors._section}{test.stale ? null : <> {C.reloadAfterError}</>}</Banner> : null}
    {detachedEdits}
    {lock ? <p className="xp-ui-help xp-section-lock">{pageLockNote(lock)}</p> : null}
    <Section surface={surface} test={test} sectionId="what">
      <TestName {...props} /><parts.Binding {...props} /><Hypothesis {...props} />
    </Section>
    <VersionsSection {...props} parts={parts} contentOnCanvas={embedded} /><GoalSection {...props} embedded={embedded} /><TargetingSection {...props} />
    <LengthSection {...props} /><ScheduleSection {...props} /><AdvancedSection {...props} />
    {!embedded ? <DeleteTestAction {...props} /> : null}
    {embedded && surface.canReadResults && test.doc.status !== 'draft' ? <ResultsBody documentVersion={`${test.doc.phase}/${test.doc.status}`} liveDocument={test.doc} statusReadPending={test.statusReadPending} preflight={test.preflight} id={id} surface={surface} onChanged={transition => { if (transition) test.acceptTransition?.(transition); void test.reload() }} /> : null}
    </div></div>
    <ReadinessBar {...props} embedded={embedded} onHeightChange={setBarHeight} />
  </div>)
}

/** Still loading with nothing to say yet: the page shows its skeleton (and the frame a title bar). */
export function isTestLoading(test: Pick<TestDocApi, 'loadState' | 'preflightRead'>): boolean {
  return test.loadState === 'loading' && !test.preflightRead?.retry && test.preflightRead?.kind !== 'signed-out'
}
