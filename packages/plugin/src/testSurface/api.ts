import { XP_IF_UPDATED_AT_HEADER } from '../constants.js'
import { contentLocaleURL } from './contentLocaleURL.js'
import type { DocId } from '../types/contracts.js'
import type {
  CohortSourcesResult, CopyPagePlan, CopyPageResult, DeleteImpactResult, WrapBlockBody, PagesResult, PlacementStatusBody, PlacementStatusResult, RestoreContentEntryBody, RestoreContentEntryResult, DismissContentEntryBody, DismissContentEntryResult, AddMetricBody, AllocateBody, ArchiveBody, DecideBody, ErrorEnvelope, MakeContentResult,
  AddMetricResult, ClickKeysResult, PauseAttribution, PauseBody, PreflightResult, PreviewTokenResult, RefusalCode, RescheduleBody, ResultsResponse, SummaryResponse, TransitionSuccess,
} from '../types/endpoints.js'
import { API_MESSAGES, refusalMessage } from './copy/common.js'
import { COHORT_REFUSALS } from './copy/cohorts.js'
import { CONTENT_ENTRY_REFUSALS } from './copy/actions.js'

// `data` is undefined when a 2xx response has no JSON body (the server always sends one; callers must not assume it).
export type ApiResult<T> = { ok: true; data: T | undefined } | {
  ok: false; status: number; code?: RefusalCode; message: string; retryable: boolean
}
type RequestOptions = NonNullable<Parameters<typeof refusalMessage>[3]>

export function createApi(apiBase: string, contentLocale?: string) {
  const collectionBase = `${apiBase.replace(/\/$/, '')}/xp-experiments`
  const base = `${apiBase.replace(/\/$/, '')}/xp/experiments`
  const route = (id: DocId, action: string) => `${base}/${encodeURIComponent(id)}/${action}`

  async function request<T>(path: () => string, method: 'GET' | 'POST' | 'DELETE', body?: unknown, options?: RequestOptions, signal?: AbortSignal, updatedAt?: string): Promise<ApiResult<T>> {
    try {
      const response = await fetch(path(), {
        method, credentials: 'include', ...(signal ? { signal } : {}),
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json', ...(updatedAt ? { [XP_IF_UPDATED_AT_HEADER]: updatedAt } : {}) }, body: JSON.stringify(body) }),
      })
      let data: unknown
      try { data = await response.json() } catch {
        if (response.ok) return { ok: true, data: undefined }
        return { ok: false, status: response.status,
          ...(response.status === 501 ? { code: 'not-implemented' as const } : {}),
          message: refusalMessage(undefined, response.status, undefined, options),
          retryable: response.status >= 500 && response.status !== 501 }
      }
      if (response.ok) return { ok: true, data: data as T }
      // Payload's own errors may omit code; future server codes retain their message.
      const envelope = data as { errors?: Array<Partial<ErrorEnvelope['errors'][number]>> } | null
      const error = Array.isArray(envelope?.errors) ? envelope.errors[0] : undefined
      const code = response.status === 501 ? 'not-implemented' : typeof error?.code === 'string' ? error.code : undefined
      return { ok: false, status: response.status, ...(code ? { code } : {}),
        message: refusalMessage(code, response.status, typeof error?.message === 'string' ? error.message : undefined, options, error?.detail),
        retryable: code === 'page-busy' || code === 'commit-unverified' || (response.status >= 500 && response.status !== 501) }
    } catch {
      return { ok: false, status: 0, message: API_MESSAGES.network, retryable: true }
    }
  }
  const post = <T>(id: DocId, action: string, body?: unknown, options?: RequestOptions) => request<T>(() => route(id, action), 'POST', body, options)
  return {
    findTestIdBySlug: async (slug: string): Promise<Extract<ApiResult<DocId>, { ok: false }> | { ok: true; data: DocId }> => {
      const result = await request<{ docs: Array<{ id: DocId }> }>(() => `${collectionBase}?where[slug][equals]=${encodeURIComponent(slug)}&depth=0&limit=1`, 'GET')
      if (!result.ok) return result
      const id = result.data?.docs?.[0]?.id
      if (id === undefined) return { ok: false, status: 404, code: 'not-found', message: refusalMessage('not-found', 404, undefined, { notFound: API_MESSAGES.testAlreadyDeleted }), retryable: false }
      return { ok: true, data: id }
    },
    deleteTest: (id: DocId, { draft = false }: { draft?: boolean } = {}) => request<unknown>(() => `${collectionBase}/${encodeURIComponent(id)}`, 'DELETE', undefined, {
      notFound: API_MESSAGES.testAlreadyDeleted,
      codes: { 'invalid-status': draft ? API_MESSAGES.testNoLongerDraft : API_MESSAGES.deleteInvalidStatus },
    }),
    wrapBlock: (body: WrapBlockBody) => request<Record<string, unknown>>(() => `${apiBase.replace(/\/$/, '')}/xp/blocks/wrap`, 'POST', body),
    pages: (query: { collection: string; q?: string; path?: string; page?: number; mode?: 'block' }, signal?: AbortSignal) =>
      request<PagesResult>(() => {
        const params = new URLSearchParams({ collection: query.collection })
        if (query.q) params.set('q', query.q)
        if (query.path !== undefined) params.set('path', query.path)
        if (query.page) params.set('page', String(query.page))
        if (query.mode) params.set('mode', query.mode)
        if (contentLocale) params.set('locale', contentLocale)
        return `${apiBase.replace(/\/$/, '')}/xp/pages?${params}`
      }, 'GET', undefined, undefined, signal),
    cohortSources: (q: string, exclude: DocId, signal?: AbortSignal) => request<CohortSourcesResult>(
      () => `${apiBase.replace(/\/$/, '')}/xp/cohort-sources?${new URLSearchParams({ q, exclude: String(exclude) })}`,
      'GET', undefined, undefined, signal),
    buildCohorts: (id: DocId) => post<{ cohorts: Array<{ key: string; members: number }> }>(id, 'build-cohorts', {}, { codes: COHORT_REFUSALS }),
    previewPageCopy: (id: DocId, arm: string, signal?: AbortSignal) => request<CopyPagePlan>(
      () => `${route(id, 'duplicate-original')}?arm=${encodeURIComponent(arm)}`, 'GET', undefined, undefined, signal),
    makePageCopy: (id: DocId, arm: string, plan: CopyPagePlan) => request<CopyPageResult>(
      () => route(id, 'duplicate-original'), 'POST', { ...plan, arm }, undefined, undefined, plan.updatedAt),
    placementStatus: (body: PlacementStatusBody) => request<PlacementStatusResult>(
      () => contentLocaleURL(`${apiBase.replace(/\/$/, '')}/xp/placements/status`, contentLocale), 'POST', body),
    start: (id: DocId, phase?: number) => post<TransitionSuccess>(id, 'start', phase === undefined ? undefined : { phase }, { codes: COHORT_REFUSALS }),
    allocate: (id: DocId, body: AllocateBody, options?: RequestOptions) => post<TransitionSuccess>(id, 'allocate', body, options),
    addMetric: (id: DocId, body: AddMetricBody, options?: RequestOptions) => post<AddMetricResult>(id, 'add-metric', body, options),
    stop: (id: DocId, phase?: number) => post<TransitionSuccess>(id, 'stop', phase === undefined ? undefined : { phase }),
    pause: (id: DocId, body: PauseBody) => post<TransitionSuccess>(id, 'pause', body),
    resume: (id: DocId, phase?: number) => post<TransitionSuccess>(id, 'resume', { phase }),
    reschedule: (id: DocId, body: RescheduleBody) => post<TransitionSuccess>(id, 'reschedule', body),
    cancelSchedule: (id: DocId, phase?: number) => post<TransitionSuccess>(id, 'cancel-schedule', { phase }),
    decide: (id: DocId, body: DecideBody) => post<TransitionSuccess>(id, 'decide', body),
    releaseHoldout: (id: DocId, phase?: number) => post<TransitionSuccess>(id, 'release-holdout', phase === undefined ? undefined : { phase }),
    releasePages: (id: DocId, phase?: number) => post<TransitionSuccess>(id, 'release-pages', phase === undefined ? undefined : { phase }),
    makeContent: (id: DocId, phase?: number) => post<MakeContentResult>(id, 'make-content', phase === undefined ? undefined : { phase }),
    dismissContentEntry: (id: DocId, body: DismissContentEntryBody) => post<DismissContentEntryResult>(id, 'content-report/dismiss', body, CONTENT_ENTRY_REFUSALS),
    restoreContentEntry: (id: DocId, body: RestoreContentEntryBody) => post<RestoreContentEntryResult>(id, 'content-report/restore', body, CONTENT_ENTRY_REFUSALS),
    archive: (id: DocId, body: ArchiveBody) => post<TransitionSuccess>(id, 'archive', body),
    clickKeys: (id: DocId) => request<ClickKeysResult>(() => route(id, 'click-keys'), 'GET'),
    deleteImpact: (id: DocId, signal?: AbortSignal) => request<DeleteImpactResult>(() => contentLocaleURL(route(id, 'delete-impact'), contentLocale), 'GET', undefined, {
      codes: { 'invalid-status': API_MESSAGES.deleteInvalidStatus }, fallback: API_MESSAGES.deleteImpactUnavailable,
    }, signal),
    preflight: (id: DocId) => request<PreflightResult>(() => contentLocaleURL(route(id, 'preflight'), contentLocale), 'GET'),
    previewToken: (id: DocId, arm: string) => request<PreviewTokenResult>(() => `${route(id, 'preview-token')}?arm=${encodeURIComponent(arm)}`, 'GET'),
    results: (id: DocId, options: { phase?: number; series?: boolean } & RequestOptions = {}) => request<ResultsResponse>(() => {
      const query = new URLSearchParams()
      if (options.phase !== undefined) query.set('phase', String(options.phase))
      if (options.series) query.set('series', '1')
      const qs = query.toString()
      return `${route(id, 'results')}${qs ? `?${qs}` : ''}`
    }, 'GET', undefined, options),
    recompute: (id: DocId) => post<{ snapshotId: string }>(id, 'recompute'),
    pausedBy: (signal: AbortSignal) => request<Record<string, PauseAttribution>>(() => `${base}/paused-by`, 'GET', undefined, undefined, signal),
    summary: async (ids: readonly DocId[]): Promise<ApiResult<SummaryResponse>> => {
      const data: SummaryResponse = {}
      // Wire format: comma-separated ids, each URI-encoded; at most 100 per request.
      for (let offset = 0; offset < ids.length; offset += 100) {
        const result = await request<SummaryResponse>(() => `${base}/summary?ids=${ids.slice(offset, offset + 100).map(id => encodeURIComponent(id)).join(',')}`, 'GET')
        if (!result.ok) return result
        Object.assign(data, result.data)
      }
      return { ok: true, data }
    },
  }
}
