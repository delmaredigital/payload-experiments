'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Arm, DocId } from '../../types/contracts.js'
import type { PreflightResult } from '../../types/endpoints.js'
import { API_MESSAGES } from '../copy/common.js'
import { documentChanged, preflightURL, readPreflight, retainPauseAttribution, statusOrRoundChanged } from '../readPreflight.js'
import { XP_IF_UPDATED_AT_HEADER } from '../../constants.js'
import { classifyReadinessRead, type ReadinessRead } from '../readinessRead.js'
import { TEST_PAGE } from '../copy/testPage.js'
import { changedPatch, editablePatch, payloadFieldErrors, sameTestValue } from './testDocument.model.js'
import type { TestDocument, TestDocumentPatch } from './testDocument.model.js'
import { watchTestDocument } from './watchTestDocument.js'

export type FieldDraft = { label: string; base: string; scope?: string; value: string; saving?: boolean; retry?: boolean }
type RefreshDocumentOptions = { reload?: boolean; discardDrafts?: boolean; checkReadiness?: boolean; fromPreflight?: boolean; deferWhileSaving?: boolean }
type QueuedEdit = { patch: TestDocumentPatch; drafts: Record<string, FieldDraft>; untracked: boolean; cancelled?: boolean; hidden?: string[] }

type View = {
  chosenPages: Partial<Record<Arm['key'], { id: DocId; path: string; title?: string; published?: boolean }>>
  doc: TestDocument | null
  preflight: PreflightResult | null
  preflightRead?: ReadinessRead
  preflightError: string | null
  preflightPending: boolean
  /** Includes field drafts, staged edits and all queued or in-flight PATCHes. */
  hasUnsaved: boolean
  fieldDrafts?: Readonly<Record<string, FieldDraft>>
  detachedDrafts?: string[]
  statusReadPending?: boolean
  documentFailure?: ReadinessRead
  documentRead: number
  loadState: 'loading' | 'ready' | 'forbidden' | 'missing' | 'error'
  saving: 'idle' | 'saving' | 'saved' | 'error'
  stale: boolean
  /** Path-specific validation errors; _section is the fallback for a section-wide refusal. */
  errors: Record<string, string>
}
// Saves outlive their mounted reader. Reopening the same document must wait for its queue.
const drainingSaves = new Map<string, Promise<void>>()

const initialView = (): View => ({ chosenPages: {}, doc: null, preflight: null, preflightError: null, preflightPending: false, hasUnsaved: false, documentRead: 0, loadState: 'loading', saving: 'idle', stale: false, errors: {} })
type Session = {
  key: string; saved: TestDocument | null; pending: QueuedEdit; queue: QueuedEdit[]
  drafts: Record<string, FieldDraft>; mountedFields: Record<string, true>; submittingDraft?: string; activePatch: boolean
  discardedPatch: TestDocumentPatch
  tail: Promise<void>; view: View; controller: AbortController
  publish: () => void
  preflightReads: number
  preflightLoading: boolean
  preflightFailures: number
  documentFailures: number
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

class DocumentReadError extends Error {
  constructor(readonly status: number) { super(API_MESSAGES.unreadable) }
}

const emptyEdit = (): QueuedEdit => ({ patch: {}, drafts: {}, untracked: false })

function optimistic(session: Session): TestDocument | null {
  if (!session.saved) return null
  return [...session.queue, session.pending].reduce<TestDocument>((doc, edit) =>
    edit.cancelled ? doc : { ...doc, ...editablePatch(doc.status, edit.hidden
      ? Object.fromEntries(Object.entries(edit.patch).filter(([key]) => !edit.hidden?.includes(key))) : edit.patch) }, { ...session.saved, ...editablePatch(session.saved.status, session.discardedPatch) })
}

function hasUnfinishedEdits(session: Session) {
  return Object.keys(session.drafts).length > 0 || session.queue.some(edit => !edit.cancelled)
    || Object.keys(session.pending.patch).length > 0 || Object.keys(session.discardedPatch).length > 0
}

function clearErrors(errors: Record<string, string>, patch: TestDocumentPatch): Record<string, string> {
  return Object.fromEntries(Object.entries(errors).filter(([path]) => !Object.hasOwn(patch, path.split('.')[0]!)))
}

function refuseEdit(session: Session, edit: QueuedEdit) {
  edit.cancelled = true
  for (const [key, submitted] of Object.entries(edit.drafts)) {
    const draft = session.drafts[key]
    if (draft === submitted) session.drafts[key] = { ...draft, saving: false, retry: true }
  }
  if (edit.untracked) {
    session.discardedPatch = { ...session.discardedPatch, ...edit.patch }
    session.view.stale = true
    session.view.errors = { _section: TEST_PAGE.staleEdit }
  }
}

function stage(session: Session, partial: TestDocumentPatch, documentRead = session.view.documentRead, status = session.saved?.status) {
  if (!session.saved || session.view.stale || session.view.statusReadPending || session.view.loadState !== 'ready' || session.controller.signal.aborted) return false
  const staleRead = documentRead !== session.view.documentRead
  const patch = editablePatch(staleRead ? status ?? session.saved.status : session.saved.status, partial)
  if (!Object.keys(patch).length) return false
  const key = session.submittingDraft
  if (staleRead) {
    // React may still show the previous read when an input event reaches the field.
    if (!key) refuseEdit(session, { patch, drafts: {}, untracked: true })
    session.publish()
    return false
  }
  if (patch.pageCollection !== undefined && patch.pageCollection !== optimistic(session)?.pageCollection) session.view.chosenPages = {}
  session.pending.patch = { ...session.pending.patch, ...patch }
  if (key && session.drafts[key]) {
    const submitted = { ...session.drafts[key], saving: true, retry: false }
    session.pending.drafts[key] = submitted
    session.drafts[key] = submitted
  } else session.pending.untracked = true
  session.view.errors = clearErrors(session.view.errors, patch)
  if (!session.queue.length) session.view.saving = 'idle'
  session.publish()
  return true
}

function adoptDocumentRead(session: Session, doc: TestDocument, unsent: QueuedEdit[]) {
  const previous = session.saved
  if (previous) {
    const changed = (key: string) => !sameTestValue(previous[key], doc[key])
    const statusChanged = changed('status')
    if (statusChanged || Object.keys(editablePatch(previous.status, { ...previous, ...doc })).some(changed)) session.view.documentRead++
    if (changed('pageCollection') || changed('arms')) session.view.chosenPages = {}
    const active = session.activePatch ? session.queue[0] : undefined
    if (active) active.hidden = [...new Set([...(active.hidden ?? []), ...Object.keys(active.patch).filter(changed)])]
    for (const edit of unsent) {
      const editable = editablePatch(doc.status, edit.patch)
      if (!edit.cancelled && Object.keys(edit.patch).some(key =>
        !Object.hasOwn(editable, key) || changed(key) && !sameTestValue(edit.patch[key as keyof TestDocumentPatch], doc[key]))) {
        refuseEdit(session, edit)
        if (edit === session.pending) session.pending = emptyEdit()
      }
    }
    for (const [key, value] of Object.entries(session.discardedPatch)) {
      if (typeof value === 'object' && changed(key)) delete session.discardedPatch[key as keyof TestDocumentPatch]
    }
  }
  session.saved = doc
}

/** Section data only: staging never saves. Call commit on blur or a section action. */
export function useTestDocument(id: DocId, { apiRoute, contentLocale, enabled = true, onDocument, onPreflight, requestPreflight }: { apiRoute: string; contentLocale?: string; enabled?: boolean; onDocument?: (doc: TestDocument) => void; onPreflight?: (preflight: PreflightResult) => void; requestPreflight?: (signal: AbortSignal, supersede?: boolean) => Promise<Response> }) {
  const observers = useRef({ onDocument, onPreflight, requestPreflight, contentLocale })
  observers.current = { onDocument, onPreflight, requestPreflight, contentLocale }
  const base = apiRoute.replace(/\/$/, '')
  const documentId = String(id)
  const key = JSON.stringify([base, documentId])
  const current = useRef<Session | null>(null)
  const commitRef = useRef<{ session: Session; commit: () => Promise<void>; refreshDocument: (options?: RefreshDocumentOptions) => Promise<true | undefined>; refreshFromPreflight: (read: ReadinessRead | undefined) => Promise<void>; refreshPreflight: (supersede?: boolean) => Promise<void>; notifyChange: () => void } | null>(null)
  const defaultAttempts = useRef(new Set<string>())
  const [state, setState] = useState<{ key: string; view: View }>(() => ({ key, view: initialView() }))

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const session: Session = {
      key, saved: null, pending: emptyEdit(), queue: [], drafts: {}, mountedFields: {}, discardedPatch: {}, activePatch: false, tail: Promise.resolve(), view: initialView(),
      controller, preflightReads: 0, preflightLoading: true, preflightFailures: 0, documentFailures: 0,
      publish() {
        if (controller.signal.aborted) return
        session.view.doc = session.view.loadState === 'ready' ? optimistic(session) : null
        session.view.fieldDrafts = { ...session.drafts }
        session.view.detachedDrafts = Object.keys(session.drafts).filter(key => !session.mountedFields[key])
        session.view.hasUnsaved = hasUnfinishedEdits(session) || session.view.stale
        session.view.preflightPending = session.preflightReads > 0 || session.preflightLoading
        setState({ key, view: { ...session.view } })
      },
    }
    current.current = session
    const url = `${base}/xp-experiments/${encodeURIComponent(documentId)}?depth=0`
    const hasQueuedSave = () => session.activePatch || session.queue.length > 0

    async function refreshFromPreflight(read: ReadinessRead | undefined) {
      if (!session.saved || !read || hasQueuedSave() || document.visibilityState !== 'visible') return
      const answer = read.answer?.document
      if (answer?.updatedAt && session.saved.updatedAt && answer.updatedAt < session.saved.updatedAt) return
      if (!documentChanged(answer, session.saved) && ![401, 403, 404].includes(read.status)) return
      if (statusOrRoundChanged(answer, session.saved)) {
        session.view.statusReadPending = true
        session.publish()
      }
      if (!session.view.documentFailure?.retry) await refreshDocument({ fromPreflight: true, deferWhileSaving: true })
    }

    let preflightRevision = 0
    let lastPreflight: { locale?: string; answer: PreflightResult } | undefined
    async function refreshPreflight(initial = false, supersede = false): Promise<void> {
      if (controller.signal.aborted) return
      const revision = ++preflightRevision
      const requestedLocale = observers.current.contentLocale
      const requestPreflight = observers.current.requestPreflight
      const previous = lastPreflight && lastPreflight.locale === requestedLocale ? lastPreflight.answer : undefined
      session.preflightLoading = true
      session.publish()
      // createApi has no signal option; this read must abort without cancelling submitted PATCHes.
      let body: unknown
      let status = 0
      try {
        const { response, body: answerBody } = await readPreflight(signal => requestPreflight?.(signal, supersede) ?? fetch(preflightURL(`${base}/xp/experiments/${encodeURIComponent(documentId)}/preflight`, requestedLocale, previous), {
          method: 'GET', credentials: 'include', cache: 'no-store', signal,
        }), controller.signal)
        status = response.status
        body = response.ok && !requestPreflight ? retainPauseAttribution(answerBody, previous) : answerBody
      } catch { /* Network, abort and timeout share the failed-read classification. */ }
      if (controller.signal.aborted) return
      if (revision !== preflightRevision) return
      if (requestedLocale !== observers.current.contentLocale) return refreshPreflight(initial, supersede)
      const read = classifyReadinessRead(status, body, session.preflightFailures + 1)
      // A preflight refusal can also reflect its own access rules. Confirm with the document endpoint.
      if (read.answer?.document || !initial && [401, 403, 404].includes(status)) {
        await refreshFromPreflight(read)
      }
      if (controller.signal.aborted || revision !== preflightRevision) return
      const failure = session.view.documentFailure?.loadState
      if (failure === 'missing' || failure === 'forbidden') return
      session.preflightLoading = false
      session.view.preflightRead = read
      session.preflightFailures = read.failed ? session.preflightFailures + 1 : 0
      const data = read.answer
      if (data) {
        lastPreflight = { locale: requestedLocale, answer: data }
        observers.current.onPreflight?.(data)
        session.view.preflight = data
        session.view.preflightError = null
        if (initial) session.view.loadState = 'ready'
      } else {
        if (status === 401 || status === 403 || status === 404) lastPreflight = undefined
        session.view.preflight = null
        session.view.preflightError = session.view.preflightRead.message ?? null
        if (initial) session.view.loadState = session.view.preflightRead.loadState === 'error' ? 'ready' : session.view.preflightRead.loadState
      }
      session.publish()
    }

    async function readDocument(forSave = false): Promise<TestDocument> {
      const { response, body } = await readPreflight(signal => fetch(url, {
        method: 'GET', credentials: 'include', cache: 'no-store', signal,
      }), forSave ? new AbortController().signal : controller.signal)
      if (!response.ok) throw new DocumentReadError(response.status)
      const doc = body as TestDocument | undefined
      if (!doc || doc.id == null || !doc.status) throw new Error(API_MESSAGES.unreadable)
      return doc
    }

    const unsent = () => [...session.queue.slice(session.activePatch ? 1 : 0), session.pending]

    function acceptRead(doc: TestDocument, previous: TestDocument | null, edits = unsent()) {
      // Parallel reads and PATCH responses can finish in either order.
      const latest = session.saved
      if (latest && typeof latest.updatedAt === 'string' && typeof doc.updatedAt === 'string') {
        if (doc.updatedAt < latest.updatedAt) return false
      } else if (latest !== previous) return false
      if (latest && sameTestValue(latest, doc)) return false
      adoptDocumentRead(session, doc, edits)
      session.publish()
      observers.current.onDocument?.(doc)
      return true
    }

    async function recoverDocument(forSave: boolean) {
      const previous = session.saved
      const doc = await readDocument(forSave)
      acceptRead(doc, previous, [...session.queue.slice(forSave ? 0 : 1), session.pending])
    }

    let documentRevision = 0
    const draining = drainingSaves.get(key)
    const drain = draining ? waitForDrain(draining, controller.signal) : undefined
    async function refreshDocument({ reload = false, discardDrafts = false, checkReadiness = false, fromPreflight = false, deferWhileSaving = false }: RefreshDocumentOptions = {}): Promise<true | undefined> {
      if (controller.signal.aborted) return
      if (discardDrafts) {
        // Reset the edits present when the person clicks Reload. Typing during the read starts a new draft.
        session.drafts = {}
        for (const edit of unsent()) edit.cancelled = true
        session.pending = emptyEdit()
        session.discardedPatch = {}
        session.view.stale = false
        if (session.view.saving === 'error') session.view.saving = 'idle'
        session.view.errors = {}
        session.publish()
      }
      const revision = ++documentRevision
      // The microtask also lets Strict Mode cancel a probe mount before issuing its GET.
      if (!session.saved || drain) await drain
      if (controller.signal.aborted) return
      const previous = session.saved
      const initial = session.view.loadState !== 'ready' && !fromPreflight
      try {
        const doc = await readDocument()
        // A save may have started while the background document read was in flight.
        if (controller.signal.aborted || revision !== documentRevision || deferWhileSaving && hasQueuedSave()) return
        session.view.statusReadPending = false
        session.documentFailures = 0
        session.view.documentFailure = undefined
        if (!initial) session.view.loadState = 'ready'
        const adopted = acceptRead(doc, previous)
        if (reload && !hasUnfinishedEdits(session)) {
          if (session.view.stale) session.view.saving = 'idle'
          session.view.stale = false
          session.view.errors = {}
          session.view.chosenPages = {}
        }
        if (!adopted || reload) session.publish()
        if (!fromPreflight && (reload || initial || checkReadiness || adopted)) {
          await refreshPreflight(initial, !initial || reload)
          return true
        }
      } catch (error) {
        if (controller.signal.aborted || revision !== documentRevision || session.saved !== previous) return
        publishDocumentFailure(error instanceof DocumentReadError ? error.status : 0)
      }
    }

    function publishDocumentFailure(status: number) {
      const read = classifyReadinessRead(status, undefined, ++session.documentFailures, { kind: 'document' })
      session.view.documentFailure = read
      if (session.view.loadState !== 'ready' || read.loadState === 'forbidden' || read.loadState === 'missing') {
        session.preflightLoading = false
        session.view.preflightRead = read
        session.view.loadState = read.loadState
      }
      session.publish()
    }

    function refreshOutcome() {
      if (controller.signal.aborted) return 'stop'
      if (session.view.documentFailure) return session.view.documentFailure.retry ? 'retry' : 'stop'
      if (session.view.preflightRead?.retry && !observers.current.requestPreflight) return 'retry'
      return session.view.loadState === 'ready' ? 'ok' : 'stop'
    }

    const versionUrl = `${base}/xp/experiments/${encodeURIComponent(documentId)}/version`
    const watch = watchTestDocument(apiRoute, documentId, async ({ broadcast, returned }) => {
      if (broadcast) {
        await refreshDocument({ checkReadiness: true })
        return refreshOutcome()
      }
      if (!returned && session.view.documentFailure?.retry && !hasQueuedSave()) {
        await refreshDocument({ checkReadiness: true, deferWhileSaving: true })
        return refreshOutcome()
      }
      const { response, body } = await readPreflight(signal => fetch(versionUrl, {
        method: 'GET', credentials: 'include', cache: 'no-store', signal,
      }), controller.signal).catch(() => ({ response: undefined, body: undefined }))
      if (controller.signal.aborted) return 'stop'
      const version = body as PreflightResult['document']
      if (!response?.ok || !version?.status || typeof version.updatedAt !== 'string' || typeof version.phase !== 'number') {
        if (response && [400, 401, 403, 404, 501].includes(response.status)) {
          publishDocumentFailure(response.status)
          return 'stop'
        }
        if (returned && session.view.loadState === 'ready' && document.visibilityState === 'visible') await refreshPreflight(false, true)
        return 'retry'
      }
      if (document.visibilityState !== 'visible') return 'ok'
      // The version endpoint can see this tab's write before its PATCH response arrives.
      if (!hasQueuedSave()) {
        const saved = session.saved
        const currentVersion = saved ? { status: saved.status, phase: saved.phase ?? 0, updatedAt: saved.updatedAt } : undefined
        const changed = currentVersion && (!currentVersion.updatedAt || version.updatedAt >= currentVersion.updatedAt)
          && documentChanged(version, currentVersion)
        if (changed && statusOrRoundChanged(version, currentVersion)) {
          session.view.statusReadPending = true
          session.publish()
        }
        if (changed || session.view.documentFailure || session.view.loadState !== 'ready') {
          const readinessRefreshed = await refreshDocument({ checkReadiness: true, deferWhileSaving: true })
          if (readinessRefreshed || !returned || session.view.loadState !== 'ready') return refreshOutcome()
        }
      }
      if (returned || !hasQueuedSave() && session.view.preflightRead?.retry && !session.preflightLoading && !observers.current.requestPreflight) {
        await refreshPreflight(false, returned)
      }
      return refreshOutcome()
    })

    // Capture each commit now, then diff against the latest server document when its turn arrives.
    function commit(): Promise<void> {
      if (!session.saved || session.view.stale || controller.signal.aborted || !Object.keys(session.pending.patch).length) return session.tail
      const queued = session.pending
      session.pending = emptyEdit()
      session.queue.push(queued)
      session.view.saving = 'saving'
      session.publish()
      const step = async () => {
        let saved = false
        let changed = false
        let failed = false
        let refresh = false
        try {
          if (!session.saved || queued.cancelled) return
          if (session.view.stale) { refuseEdit(session, queued); return }
          if (typeof session.saved.updatedAt !== 'string' || !session.saved.updatedAt) {
            await recoverDocument(true)
            if (session.view.stale || queued.cancelled) return
            if (typeof session.saved.updatedAt !== 'string' || !session.saved.updatedAt) throw new Error(API_MESSAGES.unreadable)
          }
          const baseline = session.saved
          const patch = changedPatch(baseline, queued.patch)
          changed = Object.keys(patch).length > 0
          if (changed) {
            const headers: Record<string, string> = { 'Content-Type': 'application/json' }
            if (typeof session.saved.updatedAt === 'string') headers[XP_IF_UPDATED_AT_HEADER] = session.saved.updatedAt
            session.activePatch = true
            const response = await fetch(url, {
              // Submitted saves belong to the queue, not the mounted reader's lifetime.
              method: 'PATCH', credentials: 'include',
              headers, body: JSON.stringify(patch),
            })
            const body: unknown = await response.json().catch(() => undefined)
            const errors = (body as { errors?: Array<{ code?: string; message?: string }> } | undefined)?.errors
            const staleError = response.status === 409 && Array.isArray(errors)
              ? errors.find(error => error?.code === 'stale-edit') : undefined
            if (!response.ok) {
              refresh = response.status === 409 || response.status === 403 || Array.isArray(errors) && errors.some(error => /^\S+ is locked in \w+$/.test(error.message ?? ''))
              if (!session.view.stale && !staleError) session.view.errors = { ...session.view.errors, ...payloadFieldErrors(body) }
              if (staleError && queued.untracked) {
                for (const edit of [...session.queue, session.pending]) if (!edit.cancelled) refuseEdit(session, edit)
                session.pending = emptyEdit()
              }
            }
            else {
              watch.notify()
              // Payload collection PATCH returns { doc, message }; GET returns the doc itself.
              const doc = (body as { doc?: TestDocument } | undefined)?.doc
              const readable = doc && doc.id != null && doc.status
              // A 2xx has applied even if its response body was lost. Preserve it while re-reading.
              // The old timestamp is no longer a valid baseline. The next queued save
              // must recover it with a GET before sending another PATCH.
              if (readable) {
                // This write accounts for its own changes; later queued edits can build on it.
                if (session.saved === baseline || typeof doc.updatedAt === 'string' && typeof session.saved.updatedAt === 'string' && doc.updatedAt >= session.saved.updatedAt) {
                  session.saved = doc
                  observers.current.onDocument?.(doc)
                }
              } else if (session.saved === baseline) session.saved = { ...baseline, ...patch, updatedAt: undefined }
              saved = true
              // Keep readiness pending even while recovering an unreadable successful PATCH body.
              session.preflightReads++
              session.publish()
              if (!session.view.stale) {
                session.view.errors = clearErrors(session.view.errors, patch)
                delete session.view.errors._section
              }
              if (!readable && !controller.signal.aborted) {
                await recoverDocument(false)
              }
            }
          }
        } catch (error) {
          failed = true
          if (!session.view.stale) session.view.errors = { ...session.view.errors, _section: error instanceof Error && error.message === API_MESSAGES.unreadable
            ? API_MESSAGES.unreadable : API_MESSAGES.network }
        } finally {
          session.activePatch = false
          session.queue.shift()
          if (!queued.cancelled) {
            for (const [key, submitted] of Object.entries(queued.drafts)) {
              const draft = session.drafts[key]
              if (draft !== submitted) continue
              if (saved || !changed && !failed) delete session.drafts[key]
              else session.drafts[key] = { ...draft, saving: false, retry: true }
            }
          }
          session.view.saving = session.view.stale ? 'error' : session.queue.some(edit => !edit.cancelled) ? 'saving'
            : saved ? 'saved' : changed || failed || queued.cancelled ? 'error' : 'idle'
          if (refresh && !controller.signal.aborted) {
            // Read the current status even when the refused text has to stay onscreen.
            await refreshDocument()
          }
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
        if (!session.view.stale) session.view.errors = { ...session.view.errors, _section: API_MESSAGES.network }
        session.view.saving = session.queue.length ? 'saving' : 'error'
        session.publish()
      })
      return session.tail
    }
    // Keep callbacks attached to the session, including during automatic default persistence.
    commitRef.current = { session, commit, refreshDocument, refreshFromPreflight, refreshPreflight: supersede => refreshPreflight(false, supersede), notifyChange: watch.notify }
    session.publish()
    void refreshDocument().then(async () => {
      const latest = session.saved
      if (!controller.signal.aborted && !defaultAttempts.current.has(key) && session.view.loadState === 'ready' &&
        (latest?.status === 'draft' || latest?.status === 'stopped') && latest.analysis?.plannedDurationDays == null) {
        defaultAttempts.current.add(key)
        stage(session, { analysis: { ...latest.analysis, plannedDurationDays: 28 } })
        await commit()
      }
    }).finally(() => watch.start(refreshOutcome()))
    return () => {
      watch.close()
      controller.abort()
      if (!session.queue.length && !session.activePatch) return
      const draining = session.tail
      drainingSaves.set(key, draining)
      void draining.finally(() => {
        if (drainingSaves.get(key) === draining) drainingSaves.delete(key)
      })
    }
  }, [key, base, documentId, enabled])

  const previousLocale = useRef(contentLocale)
  useEffect(() => {
    if (previousLocale.current === contentLocale) return
    previousLocale.current = contentLocale
    const entry = commitRef.current
    if (enabled && entry?.session.key === key && entry.session.view.loadState === 'ready') void entry.refreshPreflight()
  }, [contentLocale, enabled, key])

  const documentRead = state.key === key ? state.view.documentRead : undefined
  const status = state.key === key ? state.view.doc?.status : undefined
  const stagePartial = useCallback((partial: TestDocumentPatch) => {
    const session = current.current
    return session?.key === key && documentRead !== undefined ? stage(session, partial, documentRead, status) : false
  }, [key, documentRead, status])
  const trackDraft = useCallback((id: string, draft: FieldDraft | null) => {
    const session = current.current
    if (session?.key !== key || session.controller.signal.aborted) return
    if (draft) session.drafts[id] = draft
    else delete session.drafts[id]
    session.publish()
  }, [key])
  const mountDraft = useCallback((id: string) => {
    const session = current.current
    if (session?.key !== key) return
    session.mountedFields[id] = true
    if (session.drafts[id]) session.publish()
    return () => {
      delete session.mountedFields[id]
      if (session.drafts[id]) session.publish()
    }
  }, [key])
  const submitDraft = useCallback((id: string, submit: () => void) => {
    const session = current.current
    const draft = session?.drafts[id]
    if (session?.key !== key || !draft || draft.saving) return
    session.submittingDraft = id
    try { submit() } finally { session.submittingDraft = undefined }
    if (session.drafts[id] === draft) trackDraft(id, { ...draft, retry: true })
  }, [key, trackDraft])
  const commit = useCallback(() => {
    const entry = commitRef.current
    return entry?.session.key === key ? entry.commit() : Promise.resolve()
  }, [key])
  const syncDocument = useCallback((read: ReadinessRead | undefined) => {
    const entry = commitRef.current
    if (entry?.session.key === key && entry.session.view.loadState === 'ready' && !entry.session.preflightLoading) {
      void entry.refreshFromPreflight(read)
    }
  }, [key])
  const reload = useCallback(async ({ discardDrafts = false } = {}) => {
    const entry = commitRef.current
    if (entry?.session.key !== key) return
    await entry.refreshDocument({ reload: true, discardDrafts })
  }, [key])
  const refreshPreflight = useCallback((supersede = false) => {
    const entry = commitRef.current
    return entry?.session.key === key && entry.session.view.loadState === 'ready'
      ? entry.refreshPreflight(supersede) : Promise.resolve()
  }, [key])
  const choosePage = useCallback((arm: Arm['key'], page: { id: DocId; path: string; title?: string; published?: boolean }) => {
    const session = current.current
    const doc = session?.key === key ? optimistic(session) : null
    if (!session || !doc) return Promise.resolve()
    session.view.chosenPages = { ...session.view.chosenPages, [arm]: page }
    stage(session, { arms: doc.arms.map(item => item.key === arm ? { ...item, pageTarget: page.path } : item) }, documentRead, status)
    return commit()
  }, [key, commit, documentRead, status])
  // Transition responses outlive this mount just like submitted PATCHes. Publish
  // their authoritative document before attempting a mount-dependent reload.
  const notifyChange = commitRef.current?.session.key === key ? commitRef.current.notifyChange : undefined
  const transitionActions: { acceptTransition?: (result: unknown) => void } = {
    acceptTransition(result) {
      notifyChange?.()
      const doc = (result as { doc?: TestDocument } | undefined)?.doc
      if (!doc || doc.id == null || !doc.status || !Array.isArray(doc.arms) || String(doc.id) !== documentId) return
      const session = current.current
      if (session?.key === key && !session.controller.signal.aborted) {
        if (typeof doc.updatedAt === 'string' && typeof session.saved?.updatedAt === 'string' && doc.updatedAt < session.saved.updatedAt) return
        adoptDocumentRead(session, doc, [...session.queue.slice(session.activePatch ? 1 : 0), session.pending])
        session.publish()
      }
      observers.current.onDocument?.(doc)
    },
  }
  const { documentRead: _documentRead, documentFailure: _documentFailure, ...view } = state.key === key ? state.view : initialView()
  return { ...transitionActions, ...view, syncDocument, stage: stagePartial, commit, reload, refreshPreflight, choosePage, trackDraft, mountDraft, submitDraft }
}
