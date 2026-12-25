'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '../../ui/Button.js'
import { Select, Textarea, TextInput } from '../../ui/Inputs.js'
import type { DocId } from '../../types/contracts.js'
import { unsupportedContentCopy } from '../copy/readiness.js'
import type { ResultsResponse, PreflightResult, PhaseSummary } from '../../types/endpoints.js'
import type { ApiResult } from '../api.js'
import { useApi } from '../useApi.js'
import { reloadPage } from '../reload.js'
import { Banner } from '../../ui/Banner.js'
import { ACTIONS_COPY as C, actionTitle, decideCopy } from '../copy/actions.js'
import { READINESS_COPY } from '../copy/readiness.js'
import { actionGroupLabel, isDestructiveAction, type ActionGroup } from './actions.model.js'
import { decideState } from './decide.model.js'
import type { RefreshMode } from '../../results/verdictWording.js'
import { ConfirmDialog } from '../../ui/Dialog.js'
import { notifyTestDocument } from '../surface/watchTestDocument.js'

export function DecideDialog({ id, name, phase, arms, results, checks = [], unavailable, pending, onClose, apiRoute, onSuccess, onRefusal, refresh: refreshMode }: { refresh?: RefreshMode; apiRoute: string; name?: string; phase?: number; onRefusal?: () => void; unavailable?: boolean; pending?: boolean; onSuccess?: (doc?: Record<string, unknown>) => void; id: DocId; arms?: readonly ActionGroup[]; results?: ResultsResponse; checks?: PreflightResult['checks']; onClose: () => void }) {
  const api = useApi(apiRoute)
  const [snapshot, setSnapshot] = useState<ResultsResponse['snapshot']>(results?.snapshot ?? null)
  const [roundArms, setRoundArms] = useState<readonly ActionGroup[]>()
  const roundOf = (data?: ResultsResponse | null) => data?.phases?.find(round => round.phase === phase && round.phaseKind === 'test')
  const [roundMetrics, setRoundMetrics] = useState<PhaseSummary['metrics'] | undefined>(roundOf(results)?.metrics)
  const [roundEnded, setRoundEnded] = useState(roundOf(results)?.endedAt != null)
  const frozenArms = roundArms ?? arms
  const [chosen, setChosenArm] = useState<string | null>()
  const chosenArm = chosen === undefined ? snapshot?.verdict.recommendedArm ?? null : chosen
  const [note, setNote] = useState('')
  const [typed, setTyped] = useState('')
  const [loading, setLoading] = useState(!results)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const refreshing = useRef(false)
  const [error, setError] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const accessRefused = !!error && [401, 403, 404].includes(error.status)
  const statusRefused = accessRefused || error?.code === 'round-changed' || error?.code === 'invalid-status'
  const state = decideState({ snapshot, arms: frozenArms ?? [], chosenArm, note, typed, ended: roundEnded, refresh: refreshMode, metrics: roundMetrics })
  useEffect(() => {
    if (results) return
    let current = true
    void api.results(id, { phase }).then(result => {
      if (!current) return
      if (result.ok) {
        const next = result.data?.snapshot ?? null
        setSnapshot(next)
        setRoundArms(roundOf(result.data)?.arms)
        setRoundMetrics(roundOf(result.data)?.metrics)
        setRoundEnded(roundOf(result.data)?.endedAt != null)
      } else { setError(result); setLoadFailed(true) }
      setLoading(false)
    })
    return () => { current = false }
  }, [api, id, phase, results])

  async function refresh() {
    if (refreshing.current) return
    refreshing.current = true
    setLoading(true)
    const result = await api.results(id, { phase })
    refreshing.current = false
    setLoading(false)
    if (result.ok) {
      setSnapshot(result.data?.snapshot ?? null)
      setRoundArms(roundOf(result.data)?.arms)
      setRoundMetrics(roundOf(result.data)?.metrics)
      setRoundEnded(roundOf(result.data)?.endedAt != null)
      setLoadFailed(false)
    }
    else { setSnapshot(null); setError(result); setLoadFailed(true) }
  }
  async function submit() {
    if (unavailable || pending || statusRefused || inFlight.current || loading || busy || !state.canSubmit || loadFailed) return
    inFlight.current = true
    setChosenArm(chosenArm)
    setBusy(true)
    setError(null)
    const result = await api.decide(id, { ...state.body, phase })
    if (result.ok) {
      if (onSuccess) onSuccess(result.data?.doc)
      else {
        notifyTestDocument(apiRoute, id)
        reloadPage()
      }
      return
    }
    setError(result)
    if (result.code === 'confirmation-required') { await refresh() }
    else if (result.status === 409 || result.code === 'invalid-status') onRefusal?.()
    inFlight.current = false
    setBusy(false)
  }
  const enabled = !unavailable && !pending && !statusRefused && !busy && !loading && !loadFailed && state.canSubmit
  const noEvidence = !loading && !loadFailed && state.noEvidence
  const control = actionGroupLabel('control', frozenArms?.find(arm => arm.key === 'control')?.label)
  const label = state.options.find(option => option.value === chosenArm)?.label
  const noteRequired = state.guarded && Boolean(label)
  return <ConfirmDialog title={name ? actionTitle(C.titleLead.decide, name) : C.decide} description={C.decideBody} onClose={() => { onClose(); if (accessRefused) onRefusal?.() }}
    busy={busy} busyLabel={READINESS_COPY.changing}
    cancelLabel={C.cancel} error={error?.message ?? (unavailable ? C.decisionUnavailable : !loading && !frozenArms ? C.decideRoundMissing : null)}
    confirm={{ label: noEvidence ? C.decideAnyway : C.decide, disabled: !enabled, destructive: isDestructiveAction('decide'), onClick: submit }}
    secondaryAction={!unavailable && error?.retryable ? <Button disabled={busy || pending || loading || (!loadFailed && !state.canSubmit)}
      onClick={() => { if (loadFailed) { setError(null); void refresh() } else void submit() }}>{C.retry}</Button> : null}>
    {loading ? <p role="status">{C.loading}</p> : null}
    {noEvidence ? <Banner tone="warning">{C.noEvidence}</Banner> : null}
    {!loading && !loadFailed && state.caution ? <Banner tone="warning">{state.caution}</Banner> : null}
    <Select id="xp-winner" name="xp-winner" label={C.winningVersion} value={chosenArm ?? ''}
      disabled={busy || loading} required onChange={event => {
        setChosenArm(event.target.value || null)
        setTyped('')
      }}><option value="">{C.chooseVersion}</option>{state.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>
    {label ? <p>{decideCopy(label, !!frozenArms?.some(group => group.key === 'holdout'), control, chosenArm === 'control')}</p> : null}
    {checks.filter(check => check.code === 'make-content-unsupported' && check.warning).map(check => <p key={check.code}>{unsupportedContentCopy(typeof check.detail === 'string' ? check.detail : 'This page')}</p>)}
    {state.reason ? <p>{state.reason}</p> : null}
    <Textarea id="xp-note" label={noteRequired ? C.requiredNote : C.note} value={note} required={noteRequired} readOnly={busy}
      onChange={event => { if (chosenArm !== null) setChosenArm(chosenArm); setNote(event.target.value) }} />
    {state.guarded && label ? <><p>{C.typePhrase} <strong>{state.phrase}</strong></p>
      <TextInput id="xp-decide-confirmation" label={C.confirmation} value={typed} readOnly={busy}
        onChange={event => { setChosenArm(chosenArm); setTyped(event.target.value) }} /></> : null}
  </ConfirmDialog>
}
