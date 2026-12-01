'use client'
import { contentLocaleURL } from '../contentLocaleURL.js'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Arm, DocId } from '../../types/contracts.js'
import type { PreflightResult } from '../../types/endpoints.js'
import { API_MESSAGES } from '../copy/common.js'
import { readPreflight } from '../readPreflight.js'
import { XP_IF_UPDATED_AT_HEADER } from '../../constants.js'
import { useReadinessPolling } from '../useReadinessPolling.js'
import { useOnTestReturn } from '../useOnTestReturn.js'
import { classifyReadinessRead, type ReadinessRead } from '../readinessRead.js'
import { TEST_PAGE } from '../copy/testPage.js'
import { changedPatch, editablePatch, payloadFieldErrors } from './testDocument.model.js'
import type { TestDocument, TestDocumentPatch } from './testDocument.model.js'

type View = {
  chosenPages: Partial<Record<Arm['key'], { id: DocId; path: string; title?: string; published?: boolean }>>
  doc: TestDocument | null
  preflight: PreflightResult | null
  preflightRead?: ReadinessRead
  preflightError: string | null
  preflightPending: boolean
  /** Includes staged edits and all queued or in-flight PATCHes. */
  hasUnsaved: boolean
  loadState: 'loading' | 'ready' | 'forbidden' | 'missing' | 'error'
  saving: 'idle' | 'saving' | 'saved' | 'error'
  stale: boolean
  /** Path-specific validation errors; _section is the fallback for a section-wide refusal. */
  errors: Record<string, string>
}
// Saves outlive their mounted reader. Reopening the same document must wait for its queue.
const drainingSaves = new Map<string, Promise<void>>()

const initialView = (): View => ({ chosenPages: {}, doc: null, preflight: null, preflightError: null, preflightPending: false, hasUnsaved: false, loadState: 'loading', saving: 'idle', stale: false, errors: {} })
type Session = {
  key: string; saved: TestDocument | null; pending: TestDocumentPatch; queue: TestDocumentPatch[]
  tail: Promise<void>; view: View; controller: AbortController; reloading: boolean
  publish: () => void
  preflightReads: number
  preflightLoading: boolean
  preflightFailures: number
}

async function waitForDrain(draining: Promise<void> | undefined, signal: AbortSignal) {
  if (!draining) return
  let timer: ReturnType<typeof setTimeout> | undefined
  let release!: () => void
  const bounded = new Promise<void>(resolve => { release = resolve; timer = setTimeout(resolve, 15_000) })
  signal.addEventListener('abort', release, { once: true })
  try { await Promise.race([draining, bounded]) }
  finally { clearTimeout(timer); signal.removeEventListener('abort', release) }
}

function optimistic(session: Session): TestDocument | null {
  if (!session.saved) return null
  return [ ...session.queue, session.pending ].reduce<TestDocument>((doc, patch) =>
    ({ ...doc, ...editablePatch(doc.status, patch) }), session.saved)
}

function clearErrors(errors: Record<string, string>, patch: TestDocumentPatch): Record<string, string> {
  return Object.fromEntries(Object.entries(errors).filter(([path]) => !Object.hasOwn(patch, path.split('.')[0]!)))
}

function stage(session: Session, partial: TestDocumentPatch) {
  if (!session.saved || session.view.stale || session.reloading || session.view.loadState !== 'ready' || session.controller.signal.aborted) return
  const patch = editablePatch(session.saved.status, partial)
  if (!Object.keys(patch).length) return
  if (patch.pageCollection !== undefined && patch.pageCollection !== optimistic(session)?.pageCollection) session.view.chosenPages = {}
  session.pending = { ...session.pending, ...patch }
  session.view.errors = clearErrors(session.view.errors, patch)
  if (!session.queue.length) session.view.saving = 'idle'
  session.publish()
}

/** Section data only: staging never saves. Call commit on blur or a section action. */
export function useTestDocument(id: DocId, { apiRoute, contentLocale, refetchPreflightOnFocus = false, refetchDocumentOnFocus = false, enabled = true, onDocument, onPreflight, requestPreflight }: { apiRoute: string; contentLocale?: string; refetchPreflightOnFocus?: boolean; refetchDocumentOnFocus?: boolean; enabled?: boolean; onDocument?: (doc: TestDocument) => void; onPreflight?: (preflight: PreflightResult) => void; requestPreflight?: (signal: AbortSignal, supersede?: boolean) => Promise<Response> }) {
  const observers = useRef({ onDocument, onPreflight, requestPreflight, contentLocale })
  observers.current = { onDocument, onPreflight, requestPreflight, contentLocale }
  const base = apiRoute.replace(/\/$/, '')
  const documentId = String(id)
  const key = JSON.stringify([base, documentId])
  const current = useRef<Session | null>(null)
  const commitRef = useRef<{ session: Session; commit: () => Promise<void>; refreshDocument: () => Promise<void>; refreshPreflight: (supersede?: boolean) => Promise<void> } | null>(null)
  const defaultAttempts = useRef(new Set<string>())
  const [state, setState] = useState<{ key: string; view: View }>(() => ({ key, view: initialView() }))
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const session: Session = {
      key, saved: current.current?.key === key ? current.current.saved : null, pending: {}, queue: [], tail: Promise.resolve(), view: reloadCount && current.current?.key === key ? { ...current.current.view } : initialView(),
      controller, reloading: false, preflightReads: 0, preflightLoading: true, preflightFailures: current.current?.key === key ? current.current.preflightFailures : 0,
      publish() {
        if (controller.signal.aborted) return
        session.view.doc = session.view.loadState === 'ready' ? optimistic(session) : null
        session.view.hasUnsaved = session.queue.length > 0 || Object.keys(session.pending).length > 0
        session.view.preflightPending = session.preflightReads > 0 || session.preflightLoading
        setState({ key, view: { ...session.view } })
      },
    }
    current.current = session
    const url = `${base}/xp-experiments/${encodeURIComponent(documentId)}?depth=0`

    let preflightRevision = 0
    async function refreshPreflight(initial = false, supersede = false): Promise<void> {
      if (controller.signal.aborted) return
      const revision = ++preflightRevision
      const requestedLocale = observers.current.contentLocale
      session.preflightLoading = true
      session.publish()
      // createApi has no signal option; this read must abort without cancelling submitted PATCHes.
      let body: unknown
      let status = 0
      try {
        const { response, body: answerBody } = await readPreflight(signal => observers.current.requestPreflight?.(signal, supersede || initial && reloadCount > 0) ?? fetch(contentLocaleURL(`${base}/xp/experiments/${encodeURIComponent(documentId)}/preflight`, requestedLocale), {
          method: 'GET', credentials: 'include', cache: 'no-store', signal,
        }), controller.signal)
        status = response.status
        body = answerBody
      } catch { /* Network, abort and timeout share the failed-read classification. */ }
      if (controller.signal.aborted) return
      if (revision !== preflightRevision) return
      if (requestedLocale !== observers.current.contentLocale) return refreshPreflight(initial, supersede)
      session.preflightLoading = false
      session.view.preflightRead = classifyReadinessRead(status, body, session.preflightFailures + 1)
      session.preflightFailures = session.view.preflightRead.failed ? session.preflightFailures + 1 : 0
      const data = session.view.preflightRead.answer
      if (data) {
        observers.current.onPreflight?.(data)
        session.view.preflight = data
        session.view.preflightError = null
        if (initial) session.view.loadState = 'ready'
      } else {
        session.view.preflight = null
        session.view.preflightError = session.view.preflightRead.message ?? null
        if (initial) session.view.loadState = session.view.preflightRead.loadState === 'error' ? 'ready' : session.view.preflightRead.loadState
      }
      session.publish()
    }

    async function readDocument(forSave = false): Promise<TestDocument> {
      const response = await fetch(url, { method: 'GET', credentials: 'include', cache: 'no-store', ...(forSave ? {} : { signal: controller.signal }) })
      if (!response.ok) throw new Error(API_MESSAGES.unreadable)
      const doc = await response.json() as TestDocument | null
      if (!doc || doc.id == null || !doc.status) throw new Error(API_MESSAGES.unreadable)
      return doc
    }

    let documentRevision = 0
    const canRefreshDocument = () => session.view.loadState === 'ready' && !session.view.hasUnsaved
      && !session.reloading && !controller.signal.aborted
    async function refreshDocument() {
      const saved = session.saved
      if (!saved || !canRefreshDocument()) return
      const revision = ++documentRevision
      try {
        const doc = await readDocument()
        // A focus read can overlap a save or a transition. Keep the newer document and any staged edits.
        if (documentRevision !== revision || session.saved !== saved || !canRefreshDocument()) return
        if (doc.updatedAt === saved.updatedAt && doc.status === saved.status) return
        session.saved = doc
        session.view.chosenPages = {}
        session.publish()
        observers.current.onDocument?.(doc)
      } catch { /* An unsuccessful background read leaves the current test visible. */ }
    }

    // Capture each commit now, then diff against the latest server document when its turn arrives.
    function commit(): Promise<void> {
      if (!session.saved || session.view.stale || session.reloading || controller.signal.aborted || !Object.keys(session.pending).length) return session.tail
      const queued = session.pending
      session.pending = {}
      session.queue.push(queued)
      session.view.saving = 'saving'
      session.publish()
      const step = async () => {
        if (session.view.stale) return
        let saved = false
        let changed = false
        let failed = false
        try {
          if (!session.saved) return
          if (typeof session.saved.updatedAt !== 'string' || !session.saved.updatedAt) {
            session.saved = await readDocument(true)
            if (typeof session.saved.updatedAt !== 'string' || !session.saved.updatedAt) throw new Error(API_MESSAGES.unreadable)
          }
          const patch = changedPatch(session.saved, queued)
          changed = Object.keys(patch).length > 0
          if (changed) {
            const headers: Record<string, string> = { 'Content-Type': 'application/json' }
            if (typeof session.saved.updatedAt === 'string') headers[XP_IF_UPDATED_AT_HEADER] = session.saved.updatedAt
            const response = await fetch(url, {
              // Submitted saves belong to the queue, not the mounted reader's lifetime.
              method: 'PATCH', credentials: 'include',
              headers, body: JSON.stringify(patch),
            })
            const body: unknown = await response.json().catch(() => undefined)
            const errors = (body as { errors?: Array<{ code?: string; message?: string }> } | undefined)?.errors
            const staleError = response.status === 409 && Array.isArray(errors)
              ? errors.find(error => error?.code === 'stale-edit') : undefined
            if (staleError) {
              session.view.stale = true
              // Keep every typed value visible, but discard all queued sends until Reload.
              session.pending = [...session.queue, session.pending].reduce((draft, edit) => ({ ...draft, ...edit }), {})
              session.queue = []
              // Server text is never shown; the stale-edit sentence is the admin's own.
              session.view.errors = { _section: TEST_PAGE.staleEdit }
            } else if (!response.ok) session.view.errors = { ...session.view.errors, ...payloadFieldErrors(body) }
            else {
              // Payload collection PATCH returns { doc, message }; GET returns the doc itself.
              const doc = (body as { doc?: TestDocument } | undefined)?.doc
              const readable = doc && doc.id != null && doc.status
              // A 2xx has applied even if its response body was lost. Preserve it while re-reading.
              // The old timestamp is no longer a valid baseline. The next queued save
              // must recover it with a GET before sending another PATCH.
              session.saved = readable ? doc : { ...session.saved, ...patch, updatedAt: undefined }
              if (readable) observers.current.onDocument?.(doc)
              saved = true
              // Keep readiness pending even while recovering an unreadable successful PATCH body.
              session.preflightReads++
              session.publish()
              session.view.errors = clearErrors(session.view.errors, patch)
              delete session.view.errors._section
              if (!readable && !controller.signal.aborted) { session.saved = await readDocument(); observers.current.onDocument?.(session.saved) }
            }
          }
        } catch (error) {
          failed = true
          session.view.errors = { ...session.view.errors, _section: error instanceof Error && error.message === API_MESSAGES.unreadable
            ? API_MESSAGES.unreadable : API_MESSAGES.network }
        } finally {
          session.queue.shift()
          // Roll back only a refused commit. Later queued or uncommitted edits remain optimistic.
          session.view.saving = session.queue.length ? 'saving' : saved ? 'saved' : changed || failed ? 'error' : 'idle'
          session.publish()
        }
        if (saved) {
          // Recovery is complete; readiness now belongs to the latest preflight read.
          session.preflightReads--
          await refreshPreflight(false, true)
        }
      }
      // Recover both the preceding tail and this step: unexpected throws must not strand later saves.
      session.tail = session.tail.then(step, step).catch(() => {
        session.view.errors = { ...session.view.errors, _section: API_MESSAGES.network }
        session.view.saving = session.queue.length ? 'saving' : 'error'
        session.publish()
      })
      return session.tail
    }
    // Keep callbacks attached to the session, including during automatic default persistence.
    commitRef.current = { session, commit, refreshDocument, refreshPreflight: supersede => refreshPreflight(false, supersede) }
    session.publish()
    void (async () => {
      try {
        await waitForDrain(drainingSaves.get(key), controller.signal)
        if (controller.signal.aborted) return
        const { response, body } = await readPreflight(signal => fetch(url, { method: 'GET', credentials: 'include', cache: 'no-store', signal }), controller.signal)
        if (controller.signal.aborted) return
        if (!response.ok) {
          session.preflightLoading = false
          session.view.preflightRead = classifyReadinessRead(response.status, undefined, session.preflightFailures + 1, { kind: 'document' })
          session.preflightFailures = session.view.preflightRead.failed ? session.preflightFailures + 1 : 0
          session.view.loadState = session.view.preflightRead.loadState
          session.publish()
          return
        }
        const doc = body as TestDocument | undefined
        if (controller.signal.aborted) return
        if (!doc || doc.id == null || !doc.status) throw new Error(API_MESSAGES.unreadable)
        session.saved = doc
        session.view.errors = {}
        session.view.chosenPages = {}
        session.view.stale = false
        session.view.saving = 'idle'
        observers.current.onDocument?.(doc)
        await refreshPreflight(true)
        if (controller.signal.aborted) return
        session.publish()
        if (!defaultAttempts.current.has(key) && session.view.loadState === 'ready' &&
          (doc.status === 'draft' || doc.status === 'stopped') && doc.analysis?.plannedDurationDays == null) {
          defaultAttempts.current.add(key)
          stage(session, { analysis: { ...doc.analysis, plannedDurationDays: 28 } })
          await commit()
        }
      } catch {
        if (controller.signal.aborted) return
        session.preflightLoading = false
        session.view.preflightRead = classifyReadinessRead(0, undefined, ++session.preflightFailures, { kind: 'document' })
        session.view.loadState = 'error'
        session.view.errors = { _section: API_MESSAGES.unreadable }
        session.publish()
      }
    })()
    return () => {
      controller.abort()
      if (!session.queue.length) return
      const draining = session.tail
      drainingSaves.set(key, draining)
      void draining.finally(() => {
        if (drainingSaves.get(key) === draining) drainingSaves.delete(key)
      })
    }
  }, [key, base, documentId, reloadCount, enabled])

  const previousLocale = useRef(contentLocale)
  useEffect(() => {
    if (previousLocale.current === contentLocale) return
    previousLocale.current = contentLocale
    const entry = commitRef.current
    if (enabled && entry?.session.key === key && entry.session.view.loadState === 'ready') void entry.refreshPreflight()
  }, [contentLocale, enabled, key])

  const stagePartial = useCallback((partial: TestDocumentPatch) => {
    const session = current.current
    if (session?.key === key) stage(session, partial)
  }, [key])
  const commit = useCallback(() => {
    const entry = commitRef.current
    return entry?.session.key === key ? entry.commit() : Promise.resolve()
  }, [key])
  const reload = useCallback(async () => {
    const session = current.current
    if (session?.key !== key || session.reloading || session.controller.signal.aborted) return
    // Finish submitted saves before reading again; even an unexpected tail failure cannot reject reload.
    session.reloading = true
    await session.tail.catch(() => undefined)
    if (current.current === session && !session.controller.signal.aborted) setReloadCount(count => count + 1)
  }, [key])
  const refreshPreflight = useCallback((supersede = false) => {
    const entry = commitRef.current
    return entry?.session.key === key && entry.session.view.loadState === 'ready' && !entry.session.reloading
      ? entry.refreshPreflight(supersede) : Promise.resolve()
  }, [key])
  const settledRead = state.key === key ? state.view.preflightRead : undefined
  useReadinessPolling(settledRead, () => {
    if (state.view.loadState === 'ready') void refreshPreflight()
    else void reload()
  }, !requestPreflight || state.view.loadState === 'error', state.view.preflightPending)
  useOnTestReturn(useCallback(() => {
    const entry = commitRef.current
    if (refetchDocumentOnFocus && entry?.session.key === key) void entry.refreshDocument()
    if (refetchPreflightOnFocus) void refreshPreflight()
  }, [key, refetchDocumentOnFocus, refetchPreflightOnFocus, refreshPreflight]), enabled && (refetchDocumentOnFocus || refetchPreflightOnFocus))
  const choosePage = useCallback((arm: Arm['key'], page: { id: DocId; path: string; title?: string; published?: boolean }) => {
    const session = current.current
    const doc = session?.key === key ? optimistic(session) : null
    if (!session || !doc) return Promise.resolve()
    session.view.chosenPages = { ...session.view.chosenPages, [arm]: page }
    stage(session, { arms: doc.arms.map(item => item.key === arm ? { ...item, pageTarget: page.path } : item) })
    return commit()
  }, [key, commit])
  // Transition responses outlive this mount just like submitted PATCHes. Publish
  // their authoritative document before attempting a mount-dependent reload.
  const transitionActions: { acceptTransition?: (result: unknown) => void } = {
    acceptTransition(result) {
      const doc = (result as { doc?: TestDocument } | undefined)?.doc
      if (!doc || doc.id == null || !doc.status || !Array.isArray(doc.arms) || String(doc.id) !== documentId) return
      observers.current.onDocument?.(doc)
      const session = current.current
      if (session?.key === key && !session.controller.signal.aborted) { session.saved = doc; session.publish() }
    },
  }
  return { ...transitionActions, ...(state.key === key ? state.view : initialView()), stage: stagePartial, commit, reload, refreshPreflight, choosePage }
}
