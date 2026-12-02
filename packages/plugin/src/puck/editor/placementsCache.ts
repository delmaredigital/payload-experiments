import { contentLocaleURL } from '../../testSurface/contentLocaleURL.js'
import type { DocId } from '../../types/contracts.js'
import type { PreflightResult } from '../../types/endpoints.js'
import { isPreflightResult, readPreflight, READINESS_REFRESH_MS } from '../../testSurface/readPreflight.js'
import { classifyReadinessRead, type ReadinessRead } from '../../testSurface/readinessRead.js'

type Placements = PreflightResult['placements']
type Entry = { controller: AbortController; promise: Promise<Placements | undefined>; pending: boolean; blocking: boolean; startedAt: number; failures: number; value?: Placements; previousPreflight?: PreflightResult; preflight?: PreflightResult; response?: Response; read?: ReadinessRead; previousRead?: ReadinessRead }
const cache = new Map<string, Entry>()
const latest = new Map<string, Entry>()
type Consumer = (placements: Placements | undefined) => void
type Consumers = { listeners: Set<Consumer>; removeListener: (notify: Consumer) => void }
const consumers = new Map<string, Consumers>()
const keyFor = (api: string, id: DocId, contentLocale?: string) => JSON.stringify([api, String(id), ...(contentLocale ? [contentLocale] : [])])

function read(api: string, id: DocId, fresh: boolean, blocking = false, contentLocale?: string): Entry {
  const key = keyFor(api, id, contentLocale)
  const cached = cache.get(key)
  if (cached && (!fresh || cached.pending)) return cached
  const controller = new AbortController()
  const previous = latest.get(key)
  const entry: Entry = { controller, pending: true, blocking, startedAt: Date.now(), failures: previous?.failures ?? 0, value: previous?.value, previousPreflight: previous?.preflight ?? (previous?.pending ? previous.previousPreflight : undefined), previousRead: previous?.read ?? previous?.previousRead, promise: undefined! }
  cache.set(key, entry)
  latest.set(key, entry)
  for (const notify of consumers.get(key)?.listeners ?? []) notify(entry.value)
  entry.promise = (async () => {
    try {
      const { response, body: data } = await readPreflight(signal => fetch(contentLocaleURL(`${api}/xp/experiments/${encodeURIComponent(id)}/preflight`, contentLocale), {
        credentials: 'include', cache: 'no-store', signal,
      }), controller.signal)
      entry.read = classifyReadinessRead(response.status, data, entry.failures + 1, { kind: 'where-used' })
      if (!response.ok) { entry.response = new Response(JSON.stringify(data), { status: response.status, headers: response.headers }); return }
      if (!isPreflightResult(data)) return
      entry.preflight = data
      if (data.checks?.some(check => !check.ok && check.code === 'no-placements' && check.detail !== undefined)) return
      return Array.isArray(data.placements) ? data.placements : undefined
    } catch { return undefined }
  })().then(placements => {
    entry.pending = false
    entry.read ??= classifyReadinessRead(0, undefined, entry.failures + 1, { kind: 'where-used' })
    entry.failures = entry.read.failed ? entry.failures + 1 : 0
    entry.value = placements
    if (cache.get(key) === entry) {
      if (!entry.preflight) cache.delete(key)
      for (const notify of consumers.get(key)?.listeners ?? []) notify(placements)
    }
    return placements
  })
  return entry
}

/** Share mounted reads, but destructive actions always bypass settled cached knowledge. */
export function refreshPlacements(api: string, id: DocId, contentLocale?: string) { return read(api, id, true, false, contentLocale).promise }

/** Focus storms share the last attempt (including polling), at most once per ten seconds. */
export function focusPlacements(api: string, id: DocId, contentLocale?: string) {
  const previous = latest.get(keyFor(api, id, contentLocale))
  if (previous && Date.now() - previous.startedAt < 10_000) return previous.promise
  return read(api, id, true, false, contentLocale).promise
}

export function invalidatePlacements(api: string, id: DocId, contentLocale?: string) {
  const key = keyFor(api, id, contentLocale)
  cache.get(key)?.controller.abort()
  cache.delete(key)
  if (consumers.get(key)?.listeners.size) void read(api, id, true, true, contentLocale).promise
  else latest.delete(key)
}

/** Listen without starting a request; the drawer already owns its initial preflight. */
export function subscribePlacements(api: string, id: DocId, notify: (placements: Placements | undefined) => void, contentLocale?: string): () => void {
  const key = keyFor(api, id, contentLocale)
  let group = consumers.get(key)
  if (!group) {
    const listeners = new Set<Consumer>()
    group = { listeners, removeListener: notify => { listeners.delete(notify) } }
    consumers.set(key, group)
  }
  const current = group
  current.listeners.add(notify)
  let listening = true
  return () => {
    if (!listening) return
    listening = false
    current.removeListener(notify)
    if (!current.listeners.size && consumers.get(key) === current) {
      consumers.delete(key)
      latest.delete(key)
      cache.get(key)?.controller.abort()
      cache.delete(key)
    }
  }
}
export function acquirePlacements(api: string, id: DocId, notify: (placements: Placements | undefined) => void, fresh = false, contentLocale?: string): () => void {
  const release = subscribePlacements(api, id, notify, contentLocale)
  const key = keyFor(api, id, contentLocale)
  const entry = read(api, id, fresh, false, contentLocale)
  if (entry.value !== undefined) notify(entry.value)
  let active = true
  void entry.promise.then(() => { if (active && cache.get(key) === entry) notify(entry.value) })
  return () => { active = false; release() }
}

/** Drawer preflight uses this same producer and follows a superseding post-write read. */
export async function readEditorPreflight(api: string, id: DocId, signal: AbortSignal, supersede = false, contentLocale?: string): Promise<Response> {
  if (signal.aborted) return new Response(null, { status: 503 })
  const release = subscribePlacements(api, id, () => {}, contentLocale)
  signal.addEventListener('abort', release, { once: true })
  try {
    if (supersede) invalidatePlacements(api, id, contentLocale)
    const previous = latest.get(keyFor(api, id, contentLocale))
    let entry = previous && Date.now() - previous.startedAt < 10_000 ? previous : read(api, id, true, false, contentLocale)
    while (!signal.aborted) {
      await entry.promise
      if (signal.aborted) return new Response(null, { status: 503 })
      const current = latest.get(keyFor(api, id, contentLocale))
      if (current && current !== entry) { entry = current; continue }
      return entry.preflight ? Response.json(entry.preflight) : entry.response?.clone() ?? new Response(null, { status: 503 })
    }
    return new Response(null, { status: 503 })
  } finally { signal.removeEventListener('abort', release); release() }
}

/** Current readiness shares the same request and lifetime as placements. */
export function cachedPreflight(api: string, id: DocId, contentLocale?: string) {
  const entry = latest.get(keyFor(api, id, contentLocale))
  return entry?.preflight ?? (entry?.pending ? entry.previousPreflight : undefined)
}

/** Mandatory post-write/refusal reads guard Start in every shared consumer. */
export function placementsBlocking(api: string, id: DocId, contentLocale?: string) {
  const entry = cache.get(keyFor(api, id, contentLocale))
  return entry?.pending === true && entry.blocking
}

export function placementsPending(api: string, id: DocId, contentLocale?: string) { return cache.get(keyFor(api, id, contentLocale))?.pending === true }

/** Pending reads retain the complete settled classification, including terminal outcomes. */
export function cachedReadinessRead(api: string, id: DocId, contentLocale?: string) {
  const entry = latest.get(keyFor(api, id, contentLocale))
  return entry?.pending ? entry.previousRead : entry?.read
}
export function placementReadError(api: string, id: DocId, contentLocale?: string): string | undefined {
  return cachedReadinessRead(api, id, contentLocale)?.message
}

// One timer per editor document, shared by chrome, sidebar and detached drawers.
// Save/publish notices poll every four seconds; failures back off until recovery.
type NoticeRequest = { api: string; contentLocale?: string; id: DocId; subscribers: number; noticeSubscribers: number; nextAt: number; pending: boolean; release: () => void }
type NoticeSession = {
  requests: Map<string, NoticeRequest>
  removeRequest: (key: string) => void
  timer?: ReturnType<typeof setTimeout>
  visibility: () => void
  schedule: () => void
}
const notices = new WeakMap<Document, NoticeSession>()
const noticeDelay = ({ api, id, contentLocale, noticeSubscribers }: Pick<NoticeRequest, 'api' | 'id' | 'contentLocale' | 'noticeSubscribers'>) => {
  const read = cachedReadinessRead(api, id, contentLocale)
  if (read?.pollDelay && (read.failed || noticeSubscribers)) return read.pollDelay
  return read?.answer?.document ? READINESS_REFRESH_MS : null
}
export function watchPlacementNotice(api: string, id: DocId, doc: Document, contentLocale?: string, showingNotice = true): () => void {
  let session = notices.get(doc)
  if (!session) {
    const requests = new Map<string, NoticeRequest>()
    const created: NoticeSession = { requests, removeRequest: key => { requests.delete(key) }, visibility: () => {}, schedule: () => {} }
    created.schedule = () => {
      if (created.timer !== undefined) { clearTimeout(created.timer); created.timer = undefined }
      const eligible = [...created.requests.values()].filter(request => !request.pending && noticeDelay(request) !== null)
      if (doc.visibilityState !== 'visible' || !eligible.length) return
      created.timer = setTimeout(() => {
        created.timer = undefined
        if (doc.visibilityState !== 'visible') return
        const due = eligible.filter(request => created.requests.get(keyFor(request.api, request.id, request.contentLocale)) === request && request.nextAt <= Date.now())
        for (const request of due) {
          request.pending = true
          void refreshPlacements(request.api, request.id, request.contentLocale).then(() => {
            request.pending = false
            request.nextAt = Date.now() + (noticeDelay(request) ?? 0)
            if (notices.get(doc) === created) created.schedule()
          })
        }
        created.schedule()
      }, Math.max(0, Math.min(...eligible.map(request => request.nextAt)) - Date.now()))
    }
    created.visibility = () => {
      for (const request of created.requests.values()) request.nextAt = Date.now() + (noticeDelay(request) ?? 0)
      created.schedule()
    }
    session = created
    notices.set(doc, session)
    doc.addEventListener('visibilitychange', created.visibility)
  }
  const current = session
  const key = keyFor(api, id, contentLocale)
  const existing = current.requests.get(key)
  const request = existing ?? { api, id, contentLocale, subscribers: 0, noticeSubscribers: 0, nextAt: 0, pending: false, release: () => {} }
  request.subscribers++
  if (showingNotice) request.noticeSubscribers++
  if (!existing || request.noticeSubscribers === 1 && showingNotice) request.nextAt = Date.now() + (noticeDelay(request) ?? 0)
  current.requests.set(key, request)
  if (!existing) request.release = subscribePlacements(api, id, () => {
    if (placementsPending(api, id, contentLocale)) return
    // Manual/focus retries also reset the backoff after recovery.
    request.nextAt = Date.now() + (noticeDelay(request) ?? 0)
    current.schedule()
  }, contentLocale)
  current.schedule()
  let active = true
  return () => {
    if (!active) return
    active = false
    if (showingNotice && --request.noticeSubscribers === 0) request.nextAt = Date.now() + (noticeDelay(request) ?? 0)
    if (--request.subscribers === 0) { current.removeRequest(key); request.release() }
    if (!current.requests.size) {
      if (current.timer !== undefined) clearTimeout(current.timer)
      doc.removeEventListener('visibilitychange', current.visibility)
      notices.delete(doc)
    }
  }
}
