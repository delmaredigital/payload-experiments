'use client'

import { DeleteTest, type DeleteOutcome } from '../../testSurface/surface/test/DeleteTest.js'
import { DELETE_TEST } from '../../testSurface/copy/testPage.js'
import { surfaceUrls } from '../../testSurface/surfaceUrls.js'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { formatAdminURL } from 'payload/shared'
import type { PauseAttribution, SummaryResponse } from '../../types/endpoints.js'
import { fetchAllDocs } from '../../lib/fetchAllDocs.js'
import { createApi } from '../../testSurface/api.js'
import { useOnTestReturn } from '../../testSurface/useOnTestReturn.js'
import { noMatchesLine, SURFACE_COPY } from '../../testSurface/copy/surface.js'
import { Banner, EmptyState, StatusChip } from '../../ui/Feedback.js'
import { useDateFormatter } from '../../testSurface/format/useDateFormatter.js'
import { Button } from '../../ui/Button.js'
import { SearchInput } from '../../ui/Inputs.js'
import { SurfaceShell } from './SurfaceShell.js'
import { ListSkeleton } from './ListSkeleton.js'
import { sanitizeReadinessDetail } from '../../sanitizeReadinessDetail.js'
import { groupTests, homeCard } from './home.model.js'
import type { HomeTest } from './home.model.js'
import type { ReadinessContext } from '../../testSurface/surface/readiness/readiness.model.js'
import { availableActions, type ActionDecision, type ExperimentAction } from '../../testSurface/actions/actions.model.js'
import { LifecycleDialog } from '../../testSurface/actions/LifecycleAction.js'
import { useXpStepNav } from './useXpStepNav.js'
import { TestRowMenu } from './TestRowMenu.js'
import { useTestDocument } from '../../testSurface/surface/useTestDocument.js'
import type { SurfaceProps } from '../../testSurface/surface/contracts.js'
import { ConfirmDialog } from '../../ui/Dialog.js'
import { ACTIONS_COPY } from '../../testSurface/copy/actions.js'
import { API_MESSAGES } from '../../testSurface/copy/common.js'
import { useScheduleClock } from '../../testSurface/format/useScheduleClock.js'
import { READINESS_COPY } from '../../testSurface/copy/readiness.js'

const HOME_FIELDS = ['name', 'kind', 'status', 'analysis', 'arms', 'decidedAt', 'decision', 'unitType', 'flagPoint', 'updatedAt', 'phase', 'allocation', 'startedAt', 'schedule', 'pausedAt', 'pauseReason'] as const
// Typecheck fails if HomeTest gains a field the list request does not select (Payload always returns id).
const homeFieldsComplete: Exclude<keyof HomeTest, 'id'> extends (typeof HOME_FIELDS)[number] ? true : never = true
void homeFieldsComplete
const HOME_SELECT = HOME_FIELDS.map(field => `select[${field}]=true`).join('&')

type State = { loading: true } | { loading: false; error: true } | {
  loading: false; error: false; tests: HomeTest[]; summaries: SummaryResponse; summaryError: boolean; goalNames: Record<string, string>
  pauseAttributions: Record<string, PauseAttribution>
}
type Selection = { row: HomeTest; action: ExperimentAction }
export function TestsHome({ adminRoute, apiRoute, contentLocale, canManage = false, canReadResults = true, flagPoints, timeZone }: {
  adminRoute: string; apiRoute: string; timeZone?: string; contentLocale?: string; canManage?: boolean; canReadResults?: boolean; flagPoints?: SurfaceProps['flagPoints']
}) {
  useXpStepNav([{ label: SURFACE_COPY.title }])
  const api = useMemo(() => createApi(apiRoute), [apiRoute])
  const [state, setState] = useState<State>({ loading: true })
  const [search, setSearch] = useState('')
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => setAttempt(value => value + 1), [])
  const [notice, setNotice] = useState<{ outcome: DeleteOutcome }>()
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const deletedIds = useRef(new Set<string>())
  const openDialogId = useRef<string | undefined>(undefined)
  const [selection, setSelection] = useState<Selection>()
  const [dialogTest, setDialogTest] = useState<HomeTest>()
  const refreshDeferred = useRef(false)
  const returnToRow = useRef<{ id: string; trigger: Element | null } | null>(null)
  const actionList = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (notice) noticeRef.current?.focus() }, [notice])
  useEffect(() => {
    const previous = returnToRow.current
    const list = actionList.current
    const doc = noticeRef.current?.ownerDocument
    if (!previous || !doc || state.loading || openDialogId.current !== undefined) return
    if (previous.trigger?.isConnected) return
    returnToRow.current = null
    if (doc.activeElement !== doc.body && !doc.activeElement?.hasAttribute('data-dialog-focus-fallback')) return
    const row = [...list?.querySelectorAll<HTMLElement>('[data-test-row]') ?? []].find(item => item.dataset.testRow === previous.id)
    const archived = row?.closest('details:not([open])')
    const target = archived?.querySelector('summary') ?? row?.querySelector<HTMLElement>('.xp-tests-row-menu-trigger')
      ?? row?.querySelector<HTMLElement>('.xp-tests-row-action')
    ;(target ?? doc.getElementById('xp-tests-search'))?.focus()
  }, [state])
  useEffect(() => {
    const url = new URL(window.location.href)
    const deleted = url.searchParams.get('deleted')
    if (deleted === 'done' || deleted === 'already') setNotice({ outcome: deleted })
    if (url.searchParams.has('deleted')) {
      url.searchParams.delete('deleted')
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [])
  useOnTestReturn(reload)
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setState(current => current.loading || current.error ? { loading: true } : current)
    function settle(next: State) {
      if (!active) return
      // A new group can remount a row. Let its open dialog finish before replacing the list.
      if (openDialogId.current === undefined) { setState(next); return }
      refreshDeferred.current = true
      if (!next.loading && !next.error) setDialogTest(next.tests.find(test => String(test.id) === openDialogId.current))
    }
    async function load() {
      try {
        const response = await fetchAllDocs<HomeTest>(`${apiRoute.replace(/\/$/, '')}/xp-experiments?depth=0&sort=id&${HOME_SELECT}`, {
          credentials: 'include', cache: 'no-store', signal: controller.signal,
        })
        if (!response.ok) throw new Error('list')
        const docs = response.docs.sort((a, b) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0))
        if (!active) return
        const [summary, pauses] = await Promise.all([
          canReadResults ? api.summary(docs.map(doc => doc.id)) : undefined,
          canManage && docs.some(doc => doc.status === 'paused') ? api.pausedBy(controller.signal) : undefined,
        ])
        const summaries = summary?.ok ? summary.data ?? {} : {}
        const ids = [...new Set(docs.flatMap(doc => {
          const item = summaries[doc.id]
          if (!canManage || !['draft', 'stopped'].includes(doc.status) || item?.ready === true || item?.next?.code !== 'goal-in-some-versions') return []
          const detail = sanitizeReadinessDetail(item.next.code, item.next.detail) as Array<{ metricId: string | number }> | undefined
          return detail?.map(row => String(row.metricId)) ?? []
        }))]
        const goalNames: Record<string, string> = {}
        if (ids.length) {
          try {
            const query = new URLSearchParams({ 'where[id][in]': ids.join(','), depth: '0', limit: String(ids.length) })
            const response = await fetch(`${apiRoute.replace(/\/$/, '')}/xp-metrics?${query}`, { credentials: 'include', signal: controller.signal })
            const body = response.ok ? await response.json() as { docs?: Array<{ id: string | number; name?: string }> } : undefined
            for (const goal of body?.docs ?? []) if (typeof goal.name === 'string' && goal.name.trim() && ids.includes(String(goal.id))) goalNames[String(goal.id)] = goal.name
          } catch { /* An unreadable goal keeps the neutral readiness sentence. */ }
        }
        settle({ loading: false, error: false, tests: docs.filter(doc => !deletedIds.current.has(String(doc.id))), goalNames,
          summaries, summaryError: summary?.ok === false, pauseAttributions: pauses?.ok ? pauses.data ?? {} : {} })
      } catch {
        settle({ loading: false, error: true })
      }
    }
    void load()
    return () => { active = false; controller.abort() }
  }, [api, apiRoute, attempt, canManage, canReadResults])
  function showDialog(row: HomeTest, action: ExperimentAction) {
    openDialogId.current = String(row.id)
    returnToRow.current = { id: String(row.id), trigger: actionList.current?.ownerDocument.activeElement ?? null }
    setSelection({ row, action })
  }
  function closeDialog() {
    openDialogId.current = undefined
    setSelection(undefined)
    setDialogTest(undefined)
    if (refreshDeferred.current) {
      refreshDeferred.current = false
      reload()
    }
  }
  function handleDeleted(id: HomeTest['id'], outcome: DeleteOutcome) {
    deletedIds.current.add(String(id))
    setNotice({ outcome })
    setState(current => !current.loading && !current.error
      ? { ...current, tests: current.tests.filter(test => String(test.id) !== String(id)) } : current)
  }
  const retry = <Button size="sm" onClick={reload}>{SURFACE_COPY.retry}</Button>
  const newTest = <Button variant="primary" href={formatAdminURL({ adminRoute, path: '/experiments/new' })}>{SURFACE_COPY.newTest}</Button>
  const actionSurface: SurfaceProps = { adminRoute, apiRoute, contentLocale, canManage, canReadResults, timeZone,
    isAdmin: false, flagPoints: flagPoints ?? [], attributeKeys: {}, metricSources: [] }
  return <SurfaceShell adminRoute={adminRoute} crumbs={null} actions={<>
    <div className="xp-tests-search">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3.5 3.5" /></svg>
      <SearchInput id="xp-tests-search" label={SURFACE_COPY.search} placeholder={SURFACE_COPY.search}
        value={search} onChange={event => setSearch(event.target.value)} />
    </div>
    {canManage ? <Button href={surfaceUrls.goals(adminRoute)}>{SURFACE_COPY.goals}</Button> : null}
    {newTest}
  </>}>
    <p ref={noticeRef} role="status" aria-atomic="true" tabIndex={-1} data-testid="delete-notice">{notice ? notice.outcome === 'done' ? DELETE_TEST.deleted : DELETE_TEST.alreadyDeleted : ''}</p>
    {state.loading ? <ListSkeleton label={SURFACE_COPY.loading} grouped action="button" />
      : state.error ? <Banner tone="error" action={retry}>{SURFACE_COPY.loadError}</Banner>
        : <>
          {state.summaryError ? <Banner tone="error" action={retry}>{SURFACE_COPY.summaryError}</Banner> : null}
          <div ref={actionList}>{state.tests.length === 0 ? <EmptyState action={newTest}>{SURFACE_COPY.empty}</EmptyState>
            : <TestGroups timeZone={timeZone} tests={state.tests} summaries={state.summaries} goalNames={state.goalNames} pauseAttributions={state.pauseAttributions} adminRoute={adminRoute} canManage={canManage} canReadResults={canReadResults}
              onSelect={showDialog} flagPoints={flagPoints} search={search} clear={() => setSearch('')} />}</div>
        </>}
    {selection?.action.id === 'delete' ? <DeleteTest fromMenu test={dialogTest ?? selection.row} canManage={canManage}
      apiRoute={apiRoute} contentLocale={contentLocale} onDeleted={outcome => handleDeleted(selection.row.id, outcome)}
      onDialogChange={open => { if (!open) closeDialog() }} onStatusChanged={reload} />
      : selection ? <ListLifecycleDialog selection={selection} surface={actionSurface} onClose={() => { closeDialog(); reload() }} /> : null}
  </SurfaceShell>
}
function TestGroups({ tests, summaries, goalNames, pauseAttributions, adminRoute, canManage, canReadResults, onSelect, flagPoints, search, clear, timeZone }: {
  canManage: boolean; canReadResults: boolean; timeZone?: string; onSelect: (test: HomeTest, action: ExperimentAction) => void
  tests: HomeTest[]; summaries: SummaryResponse; goalNames: Record<string, string>; adminRoute: string; flagPoints?: ReadinessContext['flagPoints']; search: string; clear: () => void
  pauseAttributions: Record<string, PauseAttribution>
}) {
  const formatDate = useDateFormatter()
  const now = useScheduleClock(tests, timeZone)
  const groups = groupTests(tests, summaries, search, now)
  if (!groups.some(group => group.tests.length)) return <div className="xp-tests-no-matches"><p>{noMatchesLine(search)}</p>
    <Button variant="quiet" size="sm" onClick={clear}>{SURFACE_COPY.clear}</Button></div>
  return <>{groups.map((group, index) => {
    if (!group.tests.length) return null
    const rows = <div className="xp-tests-list">{group.tests.map(test => {
      const summary = summaries[test.id]
      const card = homeCard(test, summary, adminRoute, { formatDate, now, flagPoints, goalNames, canReadResults, timeZone,
        pauseAttribution: canManage ? pauseAttributions[test.id] : undefined })
      const ready = test.status === 'draft' && summary?.ready === true
      const actions = availableActions({ ...test, now, timeZone, canManage, canReadResults })
      const primary = ready ? actions.find(action => action.id === 'start') : undefined
      const menu = actions.filter(action => action.id !== 'start' || test.status === 'stopped')
        .map(action => action.id === 'start' && summary?.ready === false ? { ...action, unavailable: card.line } : action)
      return <article className="xp-tests-row" key={test.id} data-test-row={String(test.id)}>
        <div className="xp-tests-row-main">
          <div className="xp-tests-row-name"><a className="xp-tests-row-link" href={card.href}>{test.name}</a><span className="xp-tests-kind">{card.kind}</span>
            {group.key === 'attention' ? <span title={card.pill.tooltip}><StatusChip status={card.status} /></span> : null}
          </div>
          {card.line ? <div className="xp-tests-row-line">
            {group.key === 'attention' && card.health ? <span className={`xp-tests-health xp-tests-health--${card.health}`} aria-hidden="true" /> : null}
            <span>{card.line}</span>
          </div> : null}
          {card.scheduleLine ? <div className="xp-tests-row-line">{card.scheduleLine}</div> : null}
        </div>
        <div className="xp-ui-button-group xp-tests-row-actions">
          {primary ? <Button className="xp-tests-row-action" variant="primary" size="sm" onClick={event => {
            event.currentTarget.focus(); onSelect(test, primary)
          }}>{primary.label}</Button> : <Button className="xp-tests-row-action" size="sm" href={card.href}>{card.action}</Button>}
          {menu.length ? <TestRowMenu name={test.name} actions={menu} onSelect={action => onSelect(test, action)} /> : null}
        </div>
      </article>
    })}</div>
    const heading = <div className="xp-tests-group-head"><h2 id={`xp-tests-group-${index}`}>{group.label}</h2><span>{group.tests.length}</span></div>
    return group.key === 'archived' ? <details className="xp-tests-group" key={group.label}><summary tabIndex={0}>
      <h2 className="xp-tests-group-head">{group.label}<span>{group.tests.length}</span><span className="xp-tests-group-chevron" aria-hidden="true">›</span></h2>
    </summary>{rows}</details>
      : <section className="xp-tests-group" key={group.label} aria-labelledby={`xp-tests-group-${index}`}>{heading}{rows}</section>
  })}</>
}

function ListLifecycleDialog({ selection: { row, action }, surface, onClose }: { selection: Selection; surface: SurfaceProps; onClose: () => void }) {
  const test = useTestDocument(row.id, { apiRoute: surface.apiRoute, contentLocale: surface.contentLocale })
  const doc = test.doc
  const [opened, setOpened] = useState(false)
  const canOpen = !!doc && doc.status === row.status && (row.phase === undefined || doc.phase === row.phase) &&
    availableActions({ ...doc, decision: doc.decision as ActionDecision, timeZone: surface.timeZone, canManage: surface.canManage, canReadResults: surface.canReadResults }).some(item => item.id === action.id && !item.unavailable)
  if (!opened && canOpen) setOpened(true)
  if (opened) return <LifecycleDialog action={action} test={test} surface={surface} onClose={onClose} />
  const checking = test.loadState === 'loading'
  return <ConfirmDialog title={action.confirm.title} cancelLabel={ACTIONS_COPY.cancel} onClose={onClose}
    error={checking ? undefined : test.preflightRead?.message ?? (doc ? API_MESSAGES.roundChanged : API_MESSAGES.unreadable)}>
    {checking ? <p role="status">{READINESS_COPY.checking}</p> : null}
  </ConfirmDialog>
}
