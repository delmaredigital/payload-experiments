import type { ExperimentsServerRuntime } from '../types/runtime.js'
import type { Assignments } from '../types/assignments.js'
import { cache } from 'react'
import { headers } from 'next/headers.js'
import { XP_HEADER } from '../constants.js'
import { assign, fillFlagPoints, type AssignmentResult } from '../runtime/assign.js'
import { cohortKeysToResolve, isEntryActive } from '../runtime/eligibility.js'
import { readSignedUnit } from '../runtime/cookie.js'
import { decodeAssignmentsHeader } from '../runtime/header.js'
import { verifyPreviewToken } from '../runtime/previewToken.js'
import { isBot } from '../runtime/bot.js'
import { consentFallback } from '../proxy/consentFallback.js'
import { normalisePath, requestAttributes } from '../runtime/normalisePath.js'
import { controlAssignments, emptyAssignments } from '../proxy/control.js'
import type { Attributes, ExperimentsPluginOptions } from '../types/contracts.js'
import { emptyManifest, rememberManifest, serverManifest, suppressExposure } from './context.js'
import { serverRequest } from './request.js'
import { previewDraft } from './previewDraft.js'
import { verifiedHeaderRevision } from './headerRevision.js'
import { resolveServerCohorts } from './cohortLookup.js'
import type { Payload } from 'payload'

// The mutable cell lives in React's request cache, never a process-wide user cache.
const requestCell = cache((_runtime: object, _userId: string) => ({ value: undefined as Promise<Assignments> | undefined }))

export async function getAssignments<TUser extends { id: string | number } = { id: string | number }>(serverRuntime: ExperimentsServerRuntime<TUser>, opts?: { user?: TUser | null }): Promise<Assignments> {
  const key = opts?.user === undefined ? 'auto' : opts.user === null ? 'anonymous' : `user:${serverRuntime.userIdOf(opts.user)}`
  const cell = requestCell(serverRuntime, key)
  return cell.value ??= readAssignments(serverRuntime, opts?.user)
}

async function readAssignments<TUser extends { id: string | number }>(runtime: ExperimentsServerRuntime<TUser>, suppliedUser: TUser | null | undefined): Promise<Assignments> {
  const requestHeaders = new Headers(await headers())
  const proxy = runtime.proxyRuntime
  const clock = proxy.now ?? (() => new Date())
  let now = clock()
  const { request, hasContext, consent } = serverRequest(requestHeaders, proxy.secrets)
  const visitorId = consent === false ? undefined : readSignedUnit(requestHeaders, proxy, now.getTime())?.unitId
  let payload: Payload | undefined
  let payloadFailed = false
  try { payload = await runtime.getPayload() } catch {
    payloadFailed = true
    console.error('[payload-experiments] getPayload failed; serving non-exposable control')
  }
  const options = payload?.config?.custom?.xp as ExperimentsPluginOptions<TUser> | undefined
  let unit: { userId?: string; attributes: Attributes; sessionUnknown?: boolean } = { attributes: {} }
  try { unit = await proxy.getUnit?.(request) ?? unit } catch {
    unit = { attributes: {}, sessionUnknown: true }
    console.error('[payload-experiments] getUnit failed; treating session as unknown')
  }
  if (consent === false) unit = { attributes: unit.attributes, sessionUnknown: unit.sessionUnknown }
  let user = consent === false ? null : suppliedUser
  const canAssignUser = consent !== false && (hasContext || Boolean(visitorId))
  const canResolveUser = canAssignUser && (suppliedUser !== undefined || Boolean(runtime.getUser))
  let userFailed = false
  const resolveUser = async () => {
    if (user !== undefined) return user
    try { user = await runtime.getUser?.() ?? null } catch {
      userFailed = true
      user = null
      console.error('[payload-experiments] getUser failed; suppressing exposures')
    }
    return user
  }
  const value = requestHeaders.get(XP_HEADER)
  // Consent-false proxy headers are signed without either identity.
  let headerUserId = canAssignUser ? unit.userId : undefined
  const authenticate = (userId?: string) => verifiedHeaderRevision(value, { secrets: proxy.secrets, visitorId, userId })
  let revision = authenticate(headerUserId)
  if (revision === null && value && canResolveUser) {
    const resolved = await resolveUser()
    if (resolved) {
      const resolvedId = runtime.userIdOf(resolved)
      revision = authenticate(resolvedId)
      if (revision !== null) headerUserId = resolvedId
    }
  }
  const cached = await serverManifest(proxy)
  let manifest = cached ?? emptyManifest()
  // A cold miss has already spent its sole coldStartMs window. Do not wait again.
  if (cached && revision !== null && revision > manifest.revision) manifest = await serverManifest(proxy, true) ?? manifest
  const decoded = value && revision !== null ? decodeAssignmentsHeader(value, { secrets: proxy.secrets, visitorId, userId: headerUserId, manifest, now }) : null
  const mustResolveStaff = Boolean(options?.attributeKeys?.staff && (decoded?.sessionUnknown || unit.sessionUnknown))
  const needsUser = !decoded || decoded.deferred.length > 0 || mustResolveStaff || suppliedUser !== undefined
  if (needsUser && canResolveUser) await resolveUser()
  const pathname = hasContext ? request.nextUrl.pathname : undefined
  let attributes = requestAttributes(unit.attributes, pathname)
  if (needsUser && canResolveUser) {
    try {
      attributes = requestAttributes({ ...attributes, ...runtime.attributesOf(user ?? null) } as Attributes, pathname)
    } catch { userFailed = true }
  }
  const userId = canAssignUser ? (user === undefined ? unit.userId : user ? runtime.userIdOf(user) : undefined) : undefined
  const token = hasContext ? verifyPreviewToken(request.nextUrl.searchParams.get('xp_preview') ?? '', proxy.secrets, Math.floor(now.getTime() / 1000)) : null
  const context = {
    visitorId, userId, staff: decoded?.staff === true || unit.attributes.staff === true || attributes.staff === true,
    bot: decoded?.bot === true || isBot(requestHeaders.get('user-agent')),
    preview: decoded?.preview === true || (!visitorId && token !== null),
    sessionUnknown: needsUser && canResolveUser && !userFailed ? false : decoded?.sessionUnknown ?? unit.sessionUnknown ?? false,
    method: request.method,
  }
  const fillHostDefaults = (result: AssignmentResult) => {
    for (const point of options?.flagPoints ?? []) if (!Object.hasOwn(result.flagPoints, point.id)) {
      result.flagPoints[point.id] = { arm: 'control', params: { ...point.defaultParams }, source: 'default', exposable: false }
    }
    return result
  }
  const lastResort = () => rememberManifest(fillHostDefaults(emptyAssignments(context)), emptyManifest())
  const recompute = async (subset: typeof manifest) => {
    const unit = { visitorId, userId, sessionUnknown: context.sessionUnknown }
    const opts = { ...context, now }
    const keys = cohortKeysToResolve(subset, unit, attributes, opts)
    const pending = resolveServerCohorts(payload, { keys, visitorId, userId })
    const cohorts = pending && await pending
    if (pending) now = clock()
    return assign(subset, unit, attributes, { ...opts, now, cohorts })
  }
  let result: AssignmentResult
  if (payloadFailed) {
    try { result = controlAssignments(manifest, context, now) } catch { return lastResort() }
  }
  else if (consent === false && !decoded) {
    try { result = consentFallback(manifest, attributes, context, now) } catch {
      console.error('[payload-experiments] consent fallback failed; serving non-exposable control')
      try { result = controlAssignments(manifest, context, now) } catch {
        return lastResort()
      }
    }
  } else if (decoded) {
    result = { ...decoded, ...context, archivedWinners: { ...manifest.archivedWinners } }
    const slugs = new Set(hasContext ? decoded.deferred : [])
    if (canAssignUser && user !== undefined && userId !== headerUserId) {
      // Visitor cohort membership can also depend on the user resolved by the server.
      // A signed page assignment already selected the path served by the proxy.
      for (const e of manifest.experiments) if (e.unitType === 'user' || (e.kind !== 'page' && e.cohorts?.length)) slugs.add(e.slug)
    }
    if (slugs.size && canResolveUser && !userFailed) {
      try {
        const resolved = await recompute({ ...manifest, experiments: manifest.experiments.filter(e => slugs.has(e.slug)) })
        for (const slug of slugs) {
          result.bySlug[slug] = resolved.bySlug[slug] ?? controlAssignments(manifest, context, now).bySlug[slug]!
        }
      } catch { userFailed = true }
    }
  } else if ((!visitorId && !userId) || !hasContext) result = controlAssignments(manifest, context, now)
  else {
    try { result = await recompute(manifest) } catch {
      console.error('[payload-experiments] assign failed; serving non-exposable control')
      result = controlAssignments(manifest, context, now)
    }
  }
  // A signed assignment can cross a schedule boundary before the server renders.
  // Missing users left deferred by assign also need an explicit control.
  const controls = controlAssignments(manifest, context, now)
  for (const experiment of manifest.experiments) {
    if (!result.bySlug[experiment.slug] || !isEntryActive(experiment, now)) result.bySlug[experiment.slug] = controls.bySlug[experiment.slug]!
  }
  fillFlagPoints(result, manifest, now)
  fillHostDefaults(result)
  if (token && visitorId && payload) {
    const live = manifest.experiments.find(e => e.id === token.e && e.phase === token.p && e.arms.some(a => a.key === token.a))
    if (live) {
      result.preview = true
      if (isEntryActive(live, now)) {
        result.bySlug[live.slug] = { slug: live.slug, experimentId: live.id, arm: token.a, phase: token.p, policy: live.exposurePolicy, exposable: false, source: 'preview' }
        fillFlagPoints(result, manifest, now)
      }
    } else await previewDraft(payload, await resolveUser(), token, result, requestHeaders)
  }
  if (suppressExposure(result) || !hasContext || payloadFailed || userFailed || (mustResolveStaff && !runtime.getUser && suppliedUser === undefined)) {
    for (const assignment of Object.values(result.bySlug)) assignment.exposable = false
    for (const point of Object.values(result.flagPoints)) point.exposable = false
  }
  return rememberManifest(result, manifest, attributes)
}
