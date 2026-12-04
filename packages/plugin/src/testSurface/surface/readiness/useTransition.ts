'use client'
import { useEffect, useRef, useState } from 'react'
import type { RefusalCode } from '../../../types/endpoints.js'
import type { ApiResult } from '../../api.js'
import type { ActionTestApi } from '../contracts.js'
import { blockingSteps, pageReadinessContext } from './readiness.model.js'
import type { SurfaceProps } from '../contracts.js'
import type { ActionId } from '../../actions/actions.model.js'
import { API_MESSAGES } from '../../copy/common.js'

/** The ref closes the gap before React renders the disabled button. */
export function useTransition(test: ActionTestApi, onSuccess?: () => void, surface?: SurfaceProps, keepRefusal = false) {
  const inFlight = useRef(false)
  const [busyRound, setBusyRound] = useState<string>()
  const [checking, setChecking] = useState(false)
  const [code, setCode] = useState<RefusalCode>()
  const [error, setError] = useState<string | null>(null)
  const [reloadRequired, setReloadRequired] = useState(false)
  const round = JSON.stringify([test.doc?.id, test.doc?.status, test.doc?.phase])
  const latestRound = useRef(round)
  latestRound.current = round
  const completed = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (completed.current === undefined || completed.current === round) return
    completed.current = undefined
    inFlight.current = false
    setBusyRound(undefined)
  }, [round])
  const refusal = useRef<{ kind: ActionId | 'restart'; status: string | undefined; phase: 'rereading' | 'waiting'; answer: ActionTestApi['preflight'] } | null>(null)
  const answer = test.preflightRead?.answer ?? test.preflight
  const latestAnswer = useRef(answer)
  latestAnswer.current = answer
  // Dismissal mutates the lifetime once; a later ready answer cannot revive it.
  useEffect(() => {
    if (!refusal.current || code === 'cohort-build-timeout') return
    if (refusal.current.status !== test.doc?.status) { if (!keepRefusal) clearError(); return }
    if (refusal.current.kind !== 'start' && refusal.current.kind !== 'restart') return
    const successful = !!answer && !test.preflightError
    const explained = successful && !test.preflightRead?.failed && test.doc && ['draft', 'stopped'].includes(test.doc.status) && blockingSteps(answer, surface ? pageReadinessContext(test.doc, answer, surface) : test.doc).length > 0
    if (refusal.current.phase === 'rereading') {
      // Observe the answer even if another shared read has already begun.
      if (!checking || successful && answer !== refusal.current.answer) {
        refusal.current = { ...refusal.current, phase: 'waiting', answer }
        if (explained) clearError()
      }
    } else if (explained && answer !== refusal.current.answer) clearError()
  }, [answer, checking, code, error, keepRefusal, test.preflightPending, test.preflightError, test.doc?.status])
  function clearError() { refusal.current = null; setError(null); setCode(undefined) }
  async function run(kind: ActionId | 'restart', request: () => Promise<ApiResult<unknown>>, { closeOnSuccess = true } = {}) {
    if (inFlight.current || test.statusReadPending || (kind === 'start' || kind === 'restart' || kind === 'build-cohorts') && (test.hasUnsaved || test.saving === 'saving')) return
    clearError()
    inFlight.current = true
    setBusyRound(round)
    let refused = false
    let readDocument = false
    try {
      const result = await request()
      if (result.ok) {
        if (kind === 'build-cohorts') await test.refreshPreflight(true)
        else {
          test.acceptTransition?.(result.data)
          await test.reload()
        }
        if (closeOnSuccess) onSuccess?.()
        // Keep successful actions latched until the dialog or old status goes away.
        if (closeOnSuccess && kind !== 'allocate') {
          if (onSuccess) return
          if (latestRound.current === round) { completed.current = round; return }
        }
      } else {
        setCode(result.code)
        if (keepRefusal && [401, 403, 404].includes(result.status)) {
          setError(result.message)
          setReloadRequired(true)
          inFlight.current = false
          setBusyRound(undefined)
          return
        }
        refused = true
        readDocument = result.code !== 'cohort-build-timeout' && ([409, 403, 401, 404].includes(result.status)
          || result.code === 'invalid-status' || result.code === 'stale-draft')
        setError(result.message)
      }
    } catch {
      refused = true
      setError(API_MESSAGES.network)
    }
    if (refused) setBusyRound(undefined)
    try {
      if (refused) {
        refusal.current = { kind, status: test.doc?.status, phase: 'rereading', answer: latestAnswer.current }
        setChecking(true)
        if (readDocument) await test.reload()
        else await test.refreshPreflight(true)
      }
    } finally { inFlight.current = false; setBusyRound(undefined); setChecking(false) }
  }
  function refreshAfterDismissal() {
    if (reloadRequired) void test.reload()
  }
  const busy = busyRound !== undefined && (onSuccess !== undefined || busyRound === round)
  return { busy, checking, error, run, clearError, reloadRequired, refreshAfterDismissal }
}
