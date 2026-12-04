'use client'

import { useEffect, useMemo, useState } from 'react'
import type { DocId, ExperimentKind, Status } from '../../../types/contracts.js'
import type { PhaseSummary, ResultsResponse } from '../../../types/endpoints.js'
import { createApi, type ApiResult } from '../../api.js'
import { API_MESSAGES, refusalMessage } from '../../copy/common.js'
import { defaultRound } from '../../results/results.model.js'
import type { PageReleaseDecision } from '../../results/releasePages.model.js'

export interface ResultsDocument {
  name?: string
  flagPoint?: string
  kind?: ExperimentKind
  status: Status
  phase?: number
  arms: Array<{ key: string; kind?: string; label?: string }>
  decision?: PageReleaseDecision & { phase: number; winnerArm?: string } | null
  analysis?: { plannedDurationDays?: number | null } | null
  layer?: unknown
  layerSlices?: number[]
  allocation?: number
}
export type ResultsLoadState = 'loading' | 'ready' | 'empty' | 'forbidden' | 'missing' | 'error'
type View = { key: string; round: number | null; state: ResultsLoadState; data?: ResultsResponse; doc?: ResultsDocument; error?: string; phases?: PhaseSummary[] }

// The shared API has no collection-document read.
async function read<T>(url: string, signal: AbortSignal): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, { method: 'GET', credentials: 'include', signal })
    const data = await response.json().catch(() => undefined) as T | undefined
    if (response.ok) return { ok: true, data }
    const envelope = data as { errors?: Array<{ message?: string }> } | undefined
    return { ok: false, status: response.status, message: refusalMessage(undefined, response.status, envelope?.errors?.[0]?.message), retryable: response.status >= 500 }
  } catch {
    return { ok: false, status: 0, message: API_MESSAGES.network, retryable: true }
  }
}

export function useResults(id: DocId, { apiRoute, canReadResults, canManage = true }: { apiRoute: string; canReadResults: boolean; canManage?: boolean },
  { documentVersion, documentPhase }: { documentVersion?: string; documentPhase?: number } = {}) {
  const base = apiRoute.replace(/\/$/, '')
  const key = JSON.stringify([base, String(id), canReadResults, canManage])
  const api = useMemo(() => createApi(base), [base])
  const [selection, setSelection] = useState<{ key: string; round: number | null; documentPhase?: number }>({ key, round: null })
  const selected = selection.key === key ? selection.round : null
  // Cancel schedule moves the current phase backwards and deletes the unopened round.
  const removed = selected !== null && documentPhase !== undefined && selection.documentPhase !== undefined
    && selected <= selection.documentPhase && selected > documentPhase
  if (removed) setSelection({ key, round: null })
  const round = removed ? null : selected
  const [refresh, setRefresh] = useState(0)
  const [view, setView] = useState<View>({ key, round: null, state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    if (!canReadResults) {
      setView({ key, round, state: 'forbidden' })
      return () => controller.abort()
    }
    setView(previous => ({ key, round, state: 'loading',
      ...(previous.key === key ? { doc: previous.doc, phases: previous.phases, ...(previous.round === round ? { data: previous.data } : {}) } : {}) }))
    const encoded = encodeURIComponent(id)
    void Promise.all([
      canManage ? read<ResultsDocument>(`${base}/xp-experiments/${encoded}?depth=0`, signal)
        : Promise.resolve<ApiResult<ResultsDocument>>({ ok: true, data: undefined }),
      api.results(id, { phase: round ?? undefined, series: true, notFound: round === null ? undefined : API_MESSAGES.roundNotFound }),
    ]).then(([document, result]) => {
      if (signal.aborted) return
      const failure = !document.ok ? document : !result.ok ? result : undefined
      if (failure || !document.ok || !result.ok || (canManage && !document.data) || !result.data) {
        const state = failure?.status === 403 ? 'forbidden' : failure?.status === 404 ? 'missing' : 'error'
        setView(previous => ({ key, round, state, phases: previous.key === key ? previous.phases : undefined, error: failure?.message ?? API_MESSAGES.unreadable,
          ...(state === 'error' && previous.key === key && previous.round === round ? { data: previous.data, doc: previous.doc } : {}) }))
        return
      }
      if (round === null) {
        // Readers cannot GET the manager-only experiment collection. The results
        // endpoint already selects the decision round (or latest test round).
        const decision = result.data.decision ?? document.data?.decision
        const initial = defaultRound({ phases: result.data.phases, decision,
          status: result.data.decision ? 'decided' : document.data?.status ?? 'running' })
        if (initial !== null && initial !== result.data.snapshot?.phase) {
          setView({ key, round: null, state: 'loading', doc: document.data, phases: result.data.phases, data: { ...result.data, snapshot: null } })
          setSelection({ key, round: initial, documentPhase })
          return
        }
      }
      setView({ key, round: round ?? result.data.snapshot?.phase ?? null, state: result.data.snapshot ? 'ready' : 'empty', doc: document.data, phases: result.data.phases, data: result.data })
    })
    return () => controller.abort()
  }, [api, base, id, key, canReadResults, canManage, round, refresh, documentVersion, documentPhase])

  const current = view.key === key
  const matching = current && (round === null || view.round === round)
  const selectedRound = round ?? (current ? view.round : null)
  const state = !canReadResults ? 'forbidden' : matching ? view.state : 'loading'
  const data = matching && canReadResults ? view.data : undefined
  // Preserve options while another round loads; its snapshot is never displayed.
  const phases: PhaseSummary[] = current && canReadResults ? view.phases ?? [] : []
  return {
    api, state, data, phases, round: selectedRound, doc: current && canReadResults ? view.doc : undefined,
    error: matching ? view.error : undefined,
    setRound: (next: number) => setSelection({ key, round: next, documentPhase }),
    reload: () => { setSelection({ key, round: selectedRound, documentPhase }); setRefresh(value => value + 1) },
  }
}
