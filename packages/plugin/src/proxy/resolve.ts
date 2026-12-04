import type { NextRequest, NextResponse } from 'next/server'
import type { ExperimentsProxyRuntime } from '../types/runtime.js'
import type { Attributes } from '../types/contracts.js'
import type { Manifest } from '../types/manifest.js'
import { XP_COHORT_COOKIE, XP_HEADER, XP_REQUEST_HEADER } from '../constants.js'
import { createManifestCache } from '../manifest/cache.js'
import { assign, fillFlagPoints, type AssignmentResult } from '../runtime/assign.js'
import { cohortKeysToResolve, isEntryActive } from '../runtime/eligibility.js'
import { closedCohortKeys, readCohortCookie, updateCohortCookie } from '../runtime/cohortCookie.js'
import { resolveCohorts } from '../runtime/cohortLookup.js'
import { sign } from '../runtime/signing.js'
import { normalisePath, requestAttributes } from '../runtime/normalisePath.js'
import { isBot } from '../runtime/bot.js'
import { cookieAttributes, encodeUnitCookie, mintUnitId, readSignedUnit, unitCookieMaxAgeMs } from '../runtime/cookie.js'
import { encodeAssignmentsHeader } from '../runtime/header.js'
import { verifyPreviewToken } from '../runtime/previewToken.js'
import { pageRewrite } from './pageRewrite.js'
import { skipPath } from './skip.js'
import { controlAssignments, emptyAssignments } from './control.js'
import { consentFallback } from './consentFallback.js'
import { isPageNavigation, looksLikeNormalizedAppRouterRequest } from './pageNavigation.js'
import { assertCookieOptions } from '../runtime/cookieOptions.js'

const caches = new WeakMap<ExperimentsProxyRuntime, ReturnType<typeof createManifestCache>>()
let warnedAboutUrlNormalization = false

export interface ExperimentsProxyResult {
  responseHeaders?: Headers
  requestHeaders: Headers
  requestCookies: Array<{ name: string; value: string }>
  setCookies: Array<Exclude<Parameters<NextResponse['cookies']['set']>[0], string>>
  rewrite?: URL
}

function forwardCookie(headers: Headers, name: string, value?: string): void {
  const cookies = (headers.get('cookie') ?? '').split(';')
    .map(cookie => cookie.trim()).filter(cookie => cookie && cookie.split('=', 1)[0]?.trim() !== name)
  if (value) cookies.push(`${name}=${encodeURIComponent(value)}`)
  if (cookies.length) headers.set('cookie', cookies.join('; '))
  else headers.delete('cookie')
}

export async function resolveExperiments(request: NextRequest, proxyRuntime: ExperimentsProxyRuntime): Promise<ExperimentsProxyResult> {
  const requestHeaders = new Headers(request.headers)
  const result: ExperimentsProxyResult = { requestHeaders, requestCookies: [], setCookies: [] }
  for (const name of [...requestHeaders.keys()]) if (name.startsWith('x-xp-')) requestHeaders.delete(name)
  if (skipPath(request.nextUrl.pathname, proxyRuntime.apiRoute)) return result

  assertCookieOptions(proxyRuntime.cookie)
  const name = proxyRuntime.cookie.name
  if (!warnedAboutUrlNormalization && !request.cookies.has(name) && looksLikeNormalizedAppRouterRequest(request)) {
    warnedAboutUrlNormalization = true
    console.warn('[payload-experiments] Next.js may be stripping App Router headers. Set skipProxyUrlNormalize: true in your Next.js config. Without it, visitors who follow in-site links or continue after consent without a full page load wait until their next full page load to enroll in tests.')
  }
  const bot = isBot(request.headers.get('user-agent'))
  let consent = false
  try { consent = proxyRuntime.cookie.consent?.(request) !== false } catch {
    console.error('[payload-experiments] consent failed; treating consent as false')
  }
  const clock = proxyRuntime.now ?? (() => new Date())
  const nowMs = clock().getTime()
  const signedUnit = consent ? readSignedUnit(request, proxyRuntime, nowMs) : null
  let visitorId = signedUnit?.unitId
  let cookieValue: string | undefined
  if (consent && !signedUnit && !bot && isPageNavigation(request)) {
    try {
      const limit = proxyRuntime.rateLimitUnit
      if (limit === false || await limit?.(request) === true) {
        const id = mintUnitId()
        cookieValue = encodeUnitCookie(id, proxyRuntime.secrets, nowMs)
        visitorId = id
      }
    } catch {
      console.error('[payload-experiments] visitor ID issuance failed')
    }
  } else if (signedUnit && (signedUnit.renewedAtMs === null || nowMs - signedUnit.renewedAtMs >= unitCookieMaxAgeMs(proxyRuntime) / 2)) {
    cookieValue = encodeUnitCookie(signedUnit.unitId, proxyRuntime.secrets, signedUnit.issuedAtMs, nowMs)
  }
  // Consent applies to both unit types. Issuance only controls the visitor ID.
  // Keep Next's Flight cache key out of the signed context and preserve the app's raw query.
  const query = request.nextUrl.search.slice(1).split('&')
    .filter(part => part !== '_rsc' && !part.startsWith('_rsc=')).join('&')
  const requestPath = query ? `${request.nextUrl.pathname}?${query}` : request.nextUrl.pathname
  const requestContext = `${request.method}|${requestPath}|${consent ? 'c1' : 'c0'}`
  const signedContext = `${requestContext}|${sign(`xp:request:${requestContext}`, proxyRuntime.secrets)}`
  if (Buffer.byteLength(signedContext) <= 2048) requestHeaders.set(XP_REQUEST_HEADER, signedContext)
  if (!visitorId || cookieValue) {
    forwardCookie(requestHeaders, name, cookieValue)
    if (cookieValue) {
      result.requestCookies.push({ name, value: cookieValue })
      result.setCookies.push({ name, value: cookieValue, ...cookieAttributes(proxyRuntime, { https: request.nextUrl.protocol === 'https:' }) })
    }
  }

  let resolvedUnit: Awaited<ReturnType<NonNullable<ExperimentsProxyRuntime['getUnit']>>> = { attributes: {} }
  try { resolvedUnit = await proxyRuntime.getUnit?.(request) ?? resolvedUnit } catch {
    console.error('[payload-experiments] getUnit failed; treating session as unknown')
    resolvedUnit = { attributes: {}, sessionUnknown: true }
  }
  const { attributes: unitAttributes, sessionUnknown } = resolvedUnit
  const userId = consent ? resolvedUnit.userId : undefined
  const attributes = requestAttributes(unitAttributes, request.nextUrl.pathname)
  let cache = caches.get(proxyRuntime)
  if (!cache && proxyRuntime.loadManifest) {
    cache = createManifestCache(proxyRuntime.loadManifest)
    caches.set(proxyRuntime, cache)
  }
  const manifest = await cache?.get() ?? null
  let now = clock()
  const token = verifyPreviewToken(request.nextUrl.searchParams.get('xp_preview') ?? '', proxyRuntime.secrets, Math.floor(now.getTime() / 1000))
  const previewExperiment = token && manifest?.experiments.find(experiment => experiment.id === token.e
    && experiment.phase === token.p && (experiment.status === 'running' || experiment.status === 'decided')
    && experiment.arms.some(arm => arm.key === token.a))
  const currentManifest: Manifest = manifest ?? { v: 1, revision: 0, experiments: [], flagDefaults: {}, archivedWinners: {}, archivedPages: {} }
  const context = {
    visitorId, userId, staff: attributes.staff === true, bot,
    preview: Boolean(previewExperiment), sessionUnknown: sessionUnknown ?? false, method: request.method,
  }
  let assignments: AssignmentResult
  let assignmentFailed = false
  if (!consent) {
    try { assignments = consentFallback(currentManifest, attributes, context, now) } catch {
      console.error('[payload-experiments] identity-free fallback failed; serving non-exposable control')
      assignmentFailed = true
      try { assignments = controlAssignments(currentManifest, context, now) } catch {
        assignments = emptyAssignments(context)
      }
    }
  } else {
    try {
      const unit = { visitorId, userId, sessionUnknown }
      const opts = { ...context, now }
      const keys = cohortKeysToResolve(currentManifest, unit, attributes, opts)
      let cohorts: Map<string, boolean> | undefined
      if (keys.length) {
        // A host may already use xp_c as its unit cookie. Preserve that identity and skip caching.
        const closed = name === XP_COHORT_COOKIE ? undefined : closedCohortKeys(currentManifest, +now)
        const current = closed?.size ? readCohortCookie(request.cookies.get(XP_COHORT_COOKIE)?.value, unit, proxyRuntime.secrets, +now) : null
        const known = new Map<string, boolean>()
        const remaining = keys.filter(key => {
          const member = closed?.has(key) ? current?.entries.get(key) : undefined
          if (member === undefined) return true
          known.set(key, member)
          return false
        })
        let answered: Map<string, boolean> | undefined
        if (!signedUnit && visitorId && !userId) answered = new Map(remaining.map(key => [key, false]))
        else if (remaining.length && proxyRuntime.lookupCohorts) {
          answered = await resolveCohorts(proxyRuntime.lookupCohorts, { keys: remaining, visitorId, userId })
          now = clock()
        }
        if (answered?.size) {
          for (const [key, member] of answered) known.set(key, member)
          const updated = closed && updateCohortCookie(current, answered, closed, unit, proxyRuntime.secrets, +now)
          if (updated) {
            forwardCookie(requestHeaders, XP_COHORT_COOKIE, updated.value)
            result.requestCookies.push({ name: XP_COHORT_COOKIE, value: updated.value })
            result.setCookies.push({
              name: XP_COHORT_COOKIE, ...cookieAttributes(proxyRuntime, { https: request.nextUrl.protocol === 'https:' }), ...updated,
            })
          }
        }
        cohorts = known
      }
      assignments = assign(currentManifest, unit, attributes, { ...opts, now, cohorts })
    } catch {
      console.error('[payload-experiments] assign failed; serving non-exposable control')
      assignmentFailed = true
      try { assignments = controlAssignments(currentManifest, context, now) } catch {
        assignments = emptyAssignments(context)
      }
    }
  }
  if (previewExperiment && token) {
    if (visitorId && !assignmentFailed && isEntryActive(previewExperiment, now)) {
      assignments.deferred = assignments.deferred.filter(slug => slug !== previewExperiment.slug)
      assignments.bySlug[previewExperiment.slug] = {
        slug: previewExperiment.slug, experimentId: previewExperiment.id, arm: token.a, phase: previewExperiment.phase,
        exposable: false, policy: previewExperiment.exposurePolicy, source: 'preview',
      }
      fillFlagPoints(assignments, currentManifest, now)
    }
  }
  if (token) result.responseHeaders = new Headers({ 'Cache-Control': 'no-store' })
  if (manifest && !assignmentFailed) result.rewrite = pageRewrite(manifest, assignments, request.nextUrl, now)
  try {
    requestHeaders.set(XP_HEADER, encodeAssignmentsHeader(assignments, { secrets: proxyRuntime.secrets, manifest: manifest ?? undefined }))
  } catch {
    // The server recomputes from the signed cookie and request context.
    // Without request context it fails closed; signed c0 keeps recompute identity-free.
  }
  return result
}
