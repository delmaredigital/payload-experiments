'use client'
import { canStartTest, readyToStart } from '../../readinessRead.js'

import { DocsResponseError, fetchAllDocs } from '../../../lib/fetchAllDocs.js'
import { usePlacementLabels, placementDetailKey } from '../../placements/usePlacementLabels.js'
import { placementUncheckedCopy, scheduleOccupancyCopy } from '../../copy/readiness.js'
import { useEffect, useId, useState } from 'react'
import type { ChangeEvent } from 'react'
import { TextInput, Select, Textarea } from '../../../ui/Inputs.js'
import { ConfirmDialog } from '../../../ui/Dialog.js'
import type { AddMetricWarning, AddMetricBody, MakeContentResult as ContentResult } from '../../../types/endpoints.js'
import type { DocId } from '../../../types/contracts.js'
import type { ActionTestApi, SurfaceProps } from '../contracts.js'
import { isDestructiveAction, type ExperimentAction } from '../../actions/actions.model.js'
import { MakeContentResult } from '../../actions/MakeContentResult.js'
import { expectedConfirm, matchesConfirm } from '../../../transitions/confirmPhrases.js'
import { ACTIONS_COPY as A, actionTitle, addMetricWarningCopy } from '../../copy/actions.js'
import { REVIEW_COPY as R } from '../../copy/review.js'
import { READINESS_COPY as C } from '../../copy/readiness.js'
import { API_MESSAGES, refusalMessage } from '../../copy/common.js'
import { createApi } from '../../api.js'
import { blockingSteps, pageReadinessContext, readinessCaveats } from './readiness.model.js'
import { actionWaitMessage } from './SaveStatus.js'
import { surfaceUrls } from '../../surfaceUrls.js'
import { Button } from '../../../ui/Button.js'
import { useTransition } from './useTransition.js'
import { formatLocalDateTime, isValidTimeZone, parseLocalDateTime } from '../../../schedule/activeTime.js'
import { COHORT_EDITOR } from '../../copy/cohorts.js'
import { readCohortRule } from '../../../cohorts/rule.js'
import { audienceReview, cohortSize } from '../../review/cohortEstimate.js'
import { SCHEDULE_COPY } from '../../copy/schedule.js'
import { ScheduleDateInput } from '../test/ScheduleDateInput.js'

type Props = { test: ActionTestApi; surface: SurfaceProps; onClose(): void }

export function dialogTitle(label: string, test: ActionTestApi) {
  return test.doc?.name ? actionTitle(label, test.doc.name) : label
}

/** Prop-driven ConfirmDialog adapter: same model/copy, section reload instead of a page reload. */
const PAUSE_REASON_LIMIT = 500

export function ConfirmAction({ test, surface, action, winnerLabel, onClose, onSuccess, unavailable, now = Date.now() }: Props & {
  action: ExperimentAction; winnerLabel: string; onSuccess?: () => void; unavailable?: boolean; now?: number
}) {
  const api = createApi(surface.apiRoute)
  const [openedPhase] = useState(test.doc?.phase)
  const [openedStatus] = useState(test.doc?.status)
  const confirmationId = useId()
  const [typed, setTyped] = useState('')
  const [pauseReason, setPauseReason] = useState('')
  const configuredZone = test.doc?.schedule?.timeZone || surface.timeZone || test.preflight?.scheduleTimeZone
  const zone = configuredZone && isValidTimeZone(configuredZone) ? configuredZone : 'UTC'
  const [originalEnd] = useState(test.doc?.schedule?.endAt ?? null)
  const [endAt, setEndAt] = useState(() => formatLocalDateTime(originalEnd, zone))
  const endInstant = endAt === formatLocalDateTime(originalEnd, zone) ? originalEnd : endAt ? parseLocalDateTime(endAt, zone) : null
  const endError = action.id !== 'reschedule' || !endAt ? undefined : !endInstant ? SCHEDULE_COPY.invalidTime
    : Date.parse(endInstant) <= Math.max(now, Date.parse(test.doc?.startedAt ?? '') || 0) ? scheduleOccupancyCopy.reschedulePast : undefined
  const [content, setContent] = useState<ContentResult | null>(null)
  const [reportBusy, setReportBusy] = useState(false)
  const transition = useTransition(test, () => { onClose(); onSuccess?.() }, surface, true)
  const changed = unavailable || test.doc?.phase !== openedPhase || test.doc?.status !== openedStatus ||
    action.id === 'reschedule' && (test.doc?.schedule?.endAt ?? null) !== originalEnd
  const buildAction = action.id === 'build-cohorts'
  const wait = action.id === 'start' || buildAction ? actionWaitMessage(test) : undefined
  const [building, setBuilding] = useState(false)
  const [recoverAudience, setRecoverAudience] = useState(false)
  const review = action.id === 'start' && test.doc ? audienceReview((test.doc.targeting ?? []).flatMap(row => {
    const rule = readCohortRule(row)
    return rule ? [{ include: rule.include, size: cohortSize(rule, test.preflight?.cohortSources?.find(source => String(source.id) === rule.experiment)) }] : []
  }), test.doc.analysis?.minExposuresPerArm ?? 200, test.doc.arms.filter(arm => arm.kind !== 'holdout').length) : undefined
  const phrase = action.confirm.phrase ? expectedConfirm(action.confirm.phrase.action, winnerLabel) : null
  const ready = action.id !== 'start' || (!transition.checking && canStartTest(test, surface.editorPlacementMessage))
  const blocker = action.id === 'start' && !readyToStart(test, surface.editorPlacementMessage)
    ? test.preflightError ?? (test.doc ? blockingSteps(test.preflight, pageReadinessContext(test.doc, test.preflight, surface))[0]?.sentence : undefined) ?? C.checking
    : undefined
  const startMessage = wait ?? blocker
  const enabled = surface.canManage && !changed && ready && !test.statusReadPending && !transition.busy && !transition.reloadRequired && !recoverAudience && !wait && !endError && (!phrase || matchesConfirm(phrase, typed))
  async function submit(finish = false) {
    if (!enabled || !test.doc) return
    const { id } = test.doc
    const phase = openedPhase
    await transition.run(finish ? 'archive' : action.id === 'start' && test.doc.status === 'stopped' ? 'restart' : action.id, async () => {
      if (action.id === 'build-cohorts') return api.buildCohorts(id)
      if (finish) return api.archive(id, { mode: 'after-content', phase })
      if (action.archive) return api.archive(id, { ...action.archive, phase, ...(phrase ? { confirmation: typed.trim() } : {}) })
      if (action.id === 'start') {
        const result = await api.start(id, openedPhase)
        if (!result.ok && result.code === 'cohort-build-timeout') setRecoverAudience(true)
        return result
      }
      if (action.id === 'stop') return api.stop(id, openedPhase)
      if (action.id === 'pause') return api.pause(id, { phase, reason: pauseReason.trim() || undefined })
      if (action.id === 'resume') return api.resume(id, phase)
      if (action.id === 'cancel-schedule') return api.cancelSchedule(id, phase)
      if (action.id === 'reschedule') return api.reschedule(id, { phase, endAt: endInstant })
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
  async function buildAudience() {
    if (!test.doc || changed || wait || !surface.canManage || transition.busy) return
    setBuilding(true)
    const id = test.doc.id
    try {
      await transition.run('build-cohorts', async () => {
        const result = await api.buildCohorts(id)
        if (result.ok) setRecoverAudience(false)
        return result
      }, { closeOnSuccess: false })
    } finally { setBuilding(false) }
  }
  function close() {
    if (transition.busy || reportBusy) return
    onClose()
    transition.refreshAfterDismissal()
  }
  const label = action.confirm.label ?? action.label
  const body = action.id === 'resume' && Date.parse(test.doc?.schedule?.endAt ?? '') <= now
    ? A.resumeEndedBody : action.confirm.body
  const caveats = action.id === 'start' ? readinessCaveats(test, surface.adminRoute, 'start') : []
  const caveatText = ({ sentence, href }: { sentence: string; href?: string }) => href && !transition.busy ? <a href={href}>{sentence}</a> : sentence
  // One note reads as a plain sentence; only several make a list.
  const description = caveats.length ? <>
    <p>{body}</p>
    {caveats.length === 1 ? <p>{caveatText(caveats[0]!)}</p> : <ul>{caveats.map(caveat => <li key={caveat.key}>{caveatText(caveat)}</li>)}</ul>}
  </> : body
  return <ConfirmDialog title={action.confirm.title === label ? dialogTitle(label, test) : action.confirm.title} onClose={close}
    description={content ? undefined : description}
    busy={transition.busy || reportBusy} busyLabel={buildAction || building ? COHORT_EDITOR.progress : C.changing} cancelLabel={content ? A.done : A.cancel}
    secondaryAction={recoverAudience ? <Button disabled={!!wait || changed || transition.busy} onClick={() => void buildAudience()}>{COHORT_EDITOR.build}</Button> : undefined}
    error={transition.error ?? (changed && !transition.busy && !content ? A.actionChanged : null)}
    confirm={content ? undefined : { label, disabled: !enabled, destructive: isDestructiveAction(action.id), onClick: () => submit() }}>
    {content ? <MakeContentResult result={content} id={test.doc?.id} api={api} canManage={surface.canManage} isDecided={(content.doc?.status ?? test.doc?.status) === 'decided'}
      onRetry={() => submit()} onFinish={() => submit(true)} busy={transition.busy || test.statusReadPending} onBusyChange={setReportBusy} onActionStart={transition.clearError}
      onDocumentChange={async result => { if (result.ok) test.acceptTransition?.(result.data); await test.reload() }} /> : <>
      {phrase ? <><p>{A.typePhrase} <strong>{phrase}</strong></p>
        <TextInput id={confirmationId} label={A.confirmation} value={typed} readOnly={transition.busy} onChange={(event: ChangeEvent<HTMLInputElement>) => setTyped(event.target.value)} />
      </> : null}
      {action.id === 'pause' ? <Textarea id={confirmationId} label={A.pauseReason} value={pauseReason} maxLength={PAUSE_REASON_LIMIT}
        help={A.pauseCount(pauseReason.length, PAUSE_REASON_LIMIT)} readOnly={transition.busy}
        onChange={event => setPauseReason(event.target.value.slice(0, PAUSE_REASON_LIMIT))} /> : null}
      {action.id === 'reschedule' ? <ScheduleDateInput label={SCHEDULE_COPY.end} timeZone={zone} value={endAt} error={endError}
        readOnly={transition.busy} onChange={event => setEndAt(event.target.value)} /> : null}
    </>}
    {review?.lines.map((line, index) => <p key={index}>{line}</p>)}
    {review?.warning ? <p className="xp-ui-help">{review.warning}</p> : null}
    {!content && startMessage && startMessage !== transition.error ? <p>{startMessage}</p> : null}
  </ConfirmDialog>
}

/** AllocateDialog's validation and copy, with data supplied by the test document. */
export function AllocateAction({ test, surface, onClose }: Props) {
  const current = test.doc?.allocation ?? 100
  const [openedPhase] = useState(test.doc?.phase)
  const [value, setValue] = useState(String(Math.min(100, current + 1)))
  const transition = useTransition(test, onClose, surface, true)
  const allocation = Number(value)
  const valid = value.trim() !== '' && Number.isInteger(allocation) && allocation > current && allocation <= 100
  const changed = test.doc?.status !== 'running' || test.doc?.phase !== openedPhase
  const disabled = transition.busy || test.statusReadPending || changed || transition.reloadRequired
  return <ConfirmDialog title={dialogTitle(A.titleLead.allocate, test)} description={R.allocationBody}
    onClose={() => { onClose(); transition.refreshAfterDismissal() }} busy={transition.busy} busyLabel={C.changing} cancelLabel={A.cancel}
    error={transition.error ?? (changed && !transition.busy ? A.actionChanged : null)}
    confirm={{ label: C.allocate, disabled: disabled || !valid, onClick: () => {
      if (valid && test.doc) return transition.run('allocate', () => createApi(surface.apiRoute).allocate(test.doc!.id, { allocation, phase: openedPhase }, { notFound: API_MESSAGES.roundChanged }))
    } }}>
    <label>{C.participation}<input type="number" min={current + 1} max={100} step={1} value={value} disabled={disabled}
      onChange={event => setValue(event.target.value)} /></label>
    {!valid ? <p>{R.allocationInvalid}</p> : null}
  </ConfirmDialog>
}

/** AddMetricDialog adapter; the current round’s main goal is fixed. */
export function AddMetricAction({ test, surface, onClose }: Props) {
  const [openedPhase] = useState(test.doc?.phase)
  const [metrics, setMetrics] = useState<Array<{ id: DocId; name: string }>>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [metric, setMetric] = useState('')
  const [warnings, setWarnings] = useState<AddMetricWarning[] | null>(null)
  const placementLabels = usePlacementLabels({ details: (warnings ?? []).filter(warning => warning.code === 'placement-unchecked').map(warning => warning.detail), preflight: test.preflight, ...surface })
  const [role, setRole] = useState<AddMetricBody['role']>('secondary')
  const transition = useTransition(test, onClose, surface, true)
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
  const empty = !loading && !loadError && !available.length
  const selected = available.find(item => String(item.id) === metric)
  const changed = (test.doc?.status !== 'running' && test.doc?.status !== 'paused') || test.doc?.phase !== openedPhase
  const disabled = transition.busy || test.statusReadPending || changed ||
    transition.reloadRequired && transition.error !== API_MESSAGES.goalNotFound
  function close() {
    if (transition.busy) return
    onClose()
    transition.refreshAfterDismissal()
  }
  // The title says what this does; no description restates it.
  return <ConfirmDialog title={C.addGoal}
    onClose={close} busy={transition.busy} busyLabel={C.changing}
    cancelLabel={warnings ? A.done : A.cancel} error={warnings ? undefined : loadError ?? transition.error ?? (changed ? A.actionChanged : null)}
    confirm={warnings || empty ? undefined : {
      label: C.addGoal, disabled: disabled || loading || !!loadError || !selected, onClick: () => {
        // Goal and phase lookups share not-found; prefer the more likely missing goal without reading server text.
        if (selected && test.doc) return transition.run('add-metric', async () => {
          const result = await createApi(surface.apiRoute).addMetric(test.doc!.id, { metric: selected.id, role, phase: openedPhase }, { notFound: API_MESSAGES.goalNotFound })
          if (result.ok) {
            if (result.data?.warnings?.length) setWarnings(result.data.warnings)
            else onClose()
          }
          return result
        }, { closeOnSuccess: false })
      },
    }}>
    {warnings ? warnings.map((warning, index) => {
      const placement = warning.code === 'placement-unchecked' ? placementLabels.get(placementDetailKey(warning.detail)) : undefined
      return <p key={index}>{placement ? placement.href ? <a href={placement.href}>{placementUncheckedCopy(placement.title)}</a> : placementUncheckedCopy(placement.title) : addMetricWarningCopy(warning)}</p>
    }) : <>
      {loading ? <p role="status">{R.loadingMetrics}</p> : null}
      {empty ? <><p>{metrics.length ? R.allMetricsAttached : R.noMetrics}</p>
        <Button href={surfaceUrls.newGoal(surface.adminRoute, { return: test.doc ? String(test.doc.id) : undefined })}>{R.createGoal}</Button></> : <>
        <Select id="xp-add-goal-metric" label={R.metric} value={metric} disabled={disabled || loading} onChange={event => setMetric(event.target.value)}>
          <option value="">{R.chooseMetric}</option>
          {available.map(item => <option key={item.id} value={String(item.id)}>{item.name}</option>)}
        </Select>
        <Select id="xp-add-goal-role" label={R.role} value={role} disabled={disabled} onChange={event => setRole(event.target.value as AddMetricBody['role'])}>
          <option value="primary" disabled>{R.primary}</option><option value="secondary">{R.supporting}</option><option value="guardrail">{R.guardrail}</option>
        </Select>
      </>}
    </>}
  </ConfirmDialog>
}
