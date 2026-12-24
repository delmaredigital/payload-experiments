import type { PreflightResult } from '../types/endpoints.js'
import { contentLocaleURL } from './contentLocaleURL.js'

export const PREFLIGHT_TIMEOUT_MS = 15_000

type DocumentVersion = NonNullable<PreflightResult['document']>
export function statusOrRoundChanged(answer: DocumentVersion | undefined, current: DocumentVersion) {
  return !!answer && (answer.status !== current.status || answer.phase !== undefined && answer.phase !== current.phase)
}

export function documentChanged(answer: DocumentVersion | undefined, current: DocumentVersion) {
  return statusOrRoundChanged(answer, current) || answer?.updatedAt !== undefined && answer.updatedAt !== current.updatedAt
}

/** The answer must support both readiness and placement consumers. */
export function isPreflightResult(value: unknown): value is PreflightResult {
  const data = value as Partial<PreflightResult> | null
  return !!data && Array.isArray(data.placements) && Array.isArray(data.checks) && data.checks.every(check =>
    check && typeof check.code === 'string' && typeof check.ok === 'boolean')
}

export function preflightURL(path: string, locale?: string, previous?: PreflightResult) {
  const url = contentLocaleURL(path, locale)
  const pausedAt = previous?.document?.pausedAt
  return pausedAt === undefined ? url : `${url}${locale ? '&' : '?'}seenPause=${encodeURIComponent(pausedAt ?? '')}`
}

/** A revalidation of the same pause omits the optional user lookup. */
export function retainPauseAttribution(answer: unknown, previous?: PreflightResult): unknown {
  const attribution = previous?.pauseAttribution
  if (attribution && isPreflightResult(answer) && answer.pauseLookupSkipped === true && answer.document?.status === 'paused'
    && answer.document.pausedAt === attribution.pausedAt) return { ...answer, pauseAttribution: attribution }
  return answer
}

/** Bound the response and body read, even when a producer ignores cancellation. */
export async function readPreflight(request: (signal: AbortSignal) => Promise<Response>, signal: AbortSignal) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => { clearTimeout(timer); controller.abort(); reject(new Error('Readiness read cancelled')) }
    timer = setTimeout(cancel, PREFLIGHT_TIMEOUT_MS)
  })
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  try {
    return await Promise.race([cancelled, (async () => {
      const response = await request(controller.signal)
      const body: unknown = await response.json().catch(() => undefined)
      return { response, body }
    })()])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}
