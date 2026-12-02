'use client'
import { canStartTest, readyToStart } from '../../readinessRead.js'

import { DocsResponseError, fetchAllDocs } from '../../../lib/fetchAllDocs.js'
import { usePlacementLabels, placementDetailKey } from '../../placements/usePlacementLabels.js'
import { placementUncheckedCopy } from '../../copy/readiness.js'
import { useEffect, useState } from 'react'
import type { ChangeEvent } from 'react'
import { Button } from '../../../ui/Button.js'
import { TextInput, Select } from '../../../ui/Inputs.js'
import { Dialog } from '../../../ui/Dialog.js'
import type { AddMetricWarning, AddMetricBody, MakeContentResult as ContentResult } from '../../../types/endpoints.js'
import type { DocId } from '../../../types/contracts.js'
import type { ActionTestApi, SurfaceProps } from '../contracts.js'
import type { ExperimentAction } from '../../actions/actions.model.js'
import { MakeContentResult } from '../../actions/MakeContentResult.js'
import { expectedConfirm, matchesConfirm } from '../../../transitions/confirmPhrases.js'
import { ACTIONS_COPY as A, addMetricWarningCopy } from '../../copy/actions.js'
import { REVIEW_COPY as R } from '../../copy/review.js'
import { READINESS_COPY as C } from '../../copy/readiness.js'
import { API_MESSAGES, refusalMessage } from '../../copy/common.js'
import { createApi } from '../../api.js'
import { blockingSteps, pageReadinessContext } from './readiness.model.js'
import { actionWaitMessage } from './SaveStatus.js'
import { useTransition } from './useTransition.js'

type Props = { test: ActionTestApi; surface: SurfaceProps; onClose(): void }

/** Prop-driven ConfirmDialog adapter: same model/copy, section reload instead of a page reload. */
export function ConfirmAction({ test, surface, action, winnerLabel, onClose }: Props & { action: ExperimentAction; winnerLabel: string }) {
  const api = createApi(surface.apiRoute)
  const [openedPhase] = useState(test.doc?.phase)
  const [typed, setTyped] = useState('')
  const [content, setContent] = useState<ContentResult | null>(null)
  const [reportBusy, setReportBusy] = useState(false)
  const transition = useTransition(test, onClose, surface)
  const wait = action.id === 'start' ? actionWaitMessage(test) : undefined
  const phrase = action.confirm.phrase ? expectedConfirm(action.confirm.phrase.action, winnerLabel) : null
  const ready = action.id !== 'start' || (!transition.checking && canStartTest(test, surface.editorPlacementMessage))
  const enabled = ready && !test.statusReadPending && !transition.busy && !wait && (!phrase || matchesConfirm(phrase, typed))
  async function submit(finish = false) {
    if (!enabled || !test.doc) return
    const { id, phase } = test.doc
    await transition.run(finish ? 'archive' : action.id === 'start' && test.doc.status === 'stopped' ? 'restart' : action.id, async () => {
      if (finish) return api.archive(id, { mode: 'after-content', phase })
      if (action.archive) return api.archive(id, { ...action.archive, phase, ...(phrase ? { confirmation: typed.trim() } : {}) })
      if (action.id === 'start') return api.start(id, openedPhase)
      if (action.id === 'stop') return api.stop(id, openedPhase)
      if (action.id === 'release-holdout') return api.releaseHoldout(id, phase)
      const result = await api.makeContent(id, phase)
      if (result.ok && result.data) {
        setContent(result.data)
        return result
      }
      if (result.ok) {
        test.acceptTransition?.(undefined)
        await test.reload()
        return { ok: false, status: 0, retryable: true, message: API_MESSAGES.unreadable }
      }
      return result
    }, { closeOnSuccess: finish || action.id !== 'make-content' })
  }
  function close() {
    if (transition.busy || reportBusy) return
    onClose()
  }
  return <Dialog open initialFocus={action.id === 'start' ? undefined : 'cancel'} dismissible={!transition.busy && !reportBusy} title={action.confirm.title} onClose={close}>
    {content ? <MakeContentResult result={content} id={test.doc?.id} api={api} canManage={surface.canManage} isDecided={(content.doc?.status ?? test.doc?.status) === 'decided'}
      onRetry={() => submit()} onFinish={() => submit(true)} busy={transition.busy || test.statusReadPending} onBusyChange={setReportBusy} onActionStart={transition.clearError}
      onDocumentChange={async result => { if (result.ok) test.acceptTransition?.(result.data); await test.reload() }} /> : <>
      <p>{action.confirm.body}</p>
      {phrase ? <><p>{A.typePhrase} <strong>{phrase}</strong></p>
        <TextInput id="xp-confirmation" label={A.confirmation} value={typed} readOnly={transition.busy} onChange={(event: ChangeEvent<HTMLInputElement>) => setTyped(event.target.value)} />
      </> : null}
    </>}
    {transition.busy ? <p role="status">{C.changing}</p> : null}
    {transition.error ? <p role="alert">{transition.error}</p> : null}
    {!content && wait ? <p>{wait}</p> : !content && action.id === 'start' && !readyToStart(test, surface.editorPlacementMessage) ? <p>{test.preflightError ? test.preflightError : test.doc ? blockingSteps(test.preflight, pageReadinessContext(test.doc, test.preflight, surface))[0]?.sentence ?? C.checking : C.checking}</p> : null}
    {!content ? <Button busy={transition.busy} disabled={!enabled} onClick={() => { void submit() }}>{action.label}</Button> : null}
    <Button data-dialog-cancel disabled={transition.busy || reportBusy} onClick={close}>{content ? A.done : A.cancel}</Button>
  </Dialog>
}

/** AllocateDialog's validation and copy, with data supplied by the test document. */
export function AllocateAction({ test, surface, onClose }: Props) {
  const current = test.doc?.allocation ?? 100
  const [openedPhase] = useState(test.doc?.phase)
  const [value, setValue] = useState(String(Math.min(100, current + 1)))
  const transition = useTransition(test, onClose, surface)
  const allocation = Number(value)
  const valid = value.trim() !== '' && Number.isInteger(allocation) && allocation > current && allocation <= 100
  const disabled = transition.busy || test.statusReadPending
  return <Dialog open dismissible={!transition.busy} title={C.allocate} onClose={() => { if (!transition.busy) onClose() }}>
    <p>{R.allocationBody}</p>
    <label>{C.participation}<input type="number" min={current + 1} max={100} step={1} value={value} disabled={disabled}
      onChange={event => setValue(event.target.value)} /></label>
    {!valid ? <p>{R.allocationInvalid}</p> : null}
    {transition.busy ? <p role="status">{C.changing}</p> : null}
    {transition.error ? <p role="alert">{transition.error}</p> : null}
    <Button busy={transition.busy} disabled={disabled || !valid} onClick={() => {
      // Not-found can also mean the experiment is missing; use round copy for the missing phase record.
      if (valid && test.doc) void transition.run('allocate', () => createApi(surface.apiRoute).allocate(test.doc!.id, { allocation, phase: openedPhase }, { notFound: API_MESSAGES.roundChanged }))
    }}>{C.allocate}</Button>
    <Button disabled={transition.busy} onClick={onClose}>{A.cancel}</Button>
  </Dialog>
}

/** AddMetricDialog adapter; the primary goal is deliberately absent from the role picker. */
export function AddMetricAction({ test, surface, onClose }: Props) {
  const [metrics, setMetrics] = useState<Array<{ id: DocId; name: string }>>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [metric, setMetric] = useState('')
  const [warnings, setWarnings] = useState<AddMetricWarning[] | null>(null)
  const placementLabels = usePlacementLabels({ details: (warnings ?? []).filter(warning => warning.code === 'placement-unchecked').map(warning => warning.detail), preflight: test.preflight, ...surface })
  const [role, setRole] = useState<AddMetricBody['role']>('secondary')
  const transition = useTransition(test, onClose, surface)
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetchAllDocs<{ id: DocId; name: string }>(`${surface.apiRoute.replace(/\/$/, '')}/xp-metrics?depth=0`, { credentials: 'include', signal: controller.signal })
        if (!response.ok) throw new Error(refusalMessage(undefined, response.status))
        if (!controller.signal.aborted) setMetrics(response.docs)
      } catch (cause) {
        if (!controller.signal.aborted) setLoadError(cause instanceof DocsResponseError ? API_MESSAGES.unreadable : cause instanceof Error ? cause.message : API_MESSAGES.network)
      } finally { if (!controller.signal.aborted) setLoading(false) }
    })()
    return () => controller.abort()
  }, [surface.apiRoute])
  const attached = new Set([test.doc?.metrics?.primary, ...test.doc?.metrics?.secondary ?? [], ...test.doc?.metrics?.guardrails ?? []].filter(id => id != null).map(String))
  const available = metrics.filter(item => !attached.has(String(item.id)))
  const selected = available.find(item => String(item.id) === metric)
  const disabled = transition.busy || test.statusReadPending
  function close() {
    if (transition.busy) return
    onClose()
  }
  return <Dialog open dismissible={!transition.busy} title={C.addGoal} onClose={close}>
    {warnings ? warnings.map((warning, index) => {
      const placement = warning.code === 'placement-unchecked' ? placementLabels.get(placementDetailKey(warning.detail)) : undefined
      return <p key={index}>{placement ? placement.href ? <a href={placement.href}>{placementUncheckedCopy(placement.title)}</a> : placementUncheckedCopy(placement.title) : addMetricWarningCopy(warning)}</p>
    }) : <>
      <p>{C.addMetric}</p>
      {loading ? <p role="status">{R.loadingMetrics}</p> : null}
      <Select id="xp-add-goal-role" label={R.role} value={role} disabled={disabled} onChange={event => setRole(event.target.value as AddMetricBody['role'])}>
        <option value="secondary">{R.supporting}</option><option value="guardrail">{R.guardrail}</option>
      </Select>
      <Select id="xp-add-goal-metric" label={R.metric} value={metric} disabled={disabled || loading} onChange={event => setMetric(event.target.value)}>
        <option value="">{R.chooseMetric}</option>
        {available.map(item => <option key={item.id} value={String(item.id)}>{item.name}</option>)}
      </Select>
      {!loading && !loadError && !available.length ? <p>{R.noMetrics}</p> : null}
      {transition.busy ? <p role="status">{C.changing}</p> : null}
      {loadError || transition.error ? <p role="alert">{loadError ?? transition.error}</p> : null}
      {!loading && !loadError && available.length > 0 && !selected ? <p>{C.chooseGoalToAdd}</p> : null}
      <Button busy={transition.busy} disabled={disabled || loading || !!loadError || !selected} onClick={() => {
        // Goal and phase lookups share not-found; prefer the more likely missing goal without reading server text.
        if (selected && test.doc) void transition.run('add-metric', async () => {
          const result = await createApi(surface.apiRoute).addMetric(test.doc!.id, { metric: selected.id, role }, { notFound: API_MESSAGES.goalNotFound })
          if (result.ok) {
            if (result.data?.warnings?.length) setWarnings(result.data.warnings)
            else onClose()
          }
          return result
        }, { closeOnSuccess: false })
      }}>{C.addGoal}</Button>
    </>}
    <Button disabled={transition.busy} onClick={close}>{warnings ? A.done : A.cancel}</Button>
  </Dialog>
}
