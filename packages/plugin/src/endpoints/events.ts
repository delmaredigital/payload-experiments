import { clickKeys } from '../goals/cache.js'
import { validClickSource } from '../goals/key.js'
import { safeError } from '../log.js'
import { NextRequest } from 'next/server.js'
import type { PayloadRequest } from 'payload'
import { DEFAULT_MAX_BODY_BYTES } from '../constants.js'
import { pooledExecutor } from '../db/executor.js'
import { insertEvents } from '../db/events.js'
import { readManifestRow } from '../db/manifest.js'
import { EventsBodyError, readEvents } from '../events/body.js'
import { isPreview } from '../events/preview.js'
import { eventRequestContext, publicEventOrigin } from '../events/request.js'
import { eventRows } from '../events/rows.js'
import { assign } from '../runtime/assign.js'
import { cohortKeysToResolve, isEntryActive } from '../runtime/eligibility.js'
import { isBot } from '../runtime/bot.js'
import { readSignedUnit } from '../runtime/cookie.js'
import { requestAttributes } from '../runtime/normalisePath.js'
import { serverManifest } from '../server/context.js'
import { resolveServerCohorts } from '../server/cohortLookup.js'
import type { Attributes } from '../types/contracts.js'
import type { EndpointContext, ErrorEnvelope } from '../types/endpoints.js'

const accepted = () => Response.json({}, { status: 202 })
type DropCounts = WeakMap<PayloadRequest['payload'], { count: number; nextLogAt: number }>
const originDrops: DropCounts = new WeakMap()
const inactiveDrops: DropCounts = new WeakMap()

function logSessionLookupError(payload: PayloadRequest['payload'], error: unknown): void {
  try { payload.logger.error({ err: safeError(error) }, 'Experiments: events session lookup failed') } catch { /* Logging must never affect the request. */ }
}

function countDrop(payload: PayloadRequest['payload'], counts: DropCounts, now: number): void {
  const drops = counts.get(payload) ?? { count: 0, nextLogAt: 0 }
  counts.set(payload, drops)
  drops.count += 1
  if (now < drops.nextLogAt) return
  drops.nextLogAt = now + 60_000
  try {
    if (counts === originDrops) {
      payload.logger.warn({ droppedRequests: drops.count }, 'Experiments: browser event requests dropped by origin check')
    } else {
      payload.logger.warn({ droppedRequests: drops.count }, 'Experiments: browser event requests with exposures dropped for inactive or unavailable tests')
    }
    drops.count = 0
  } catch { /* Logging must never affect the request. */ }
}

function isExposure(event: unknown): event is { type: 'exposure'; experiment: string; phase: number; arm: string; policy: string } {
  return event !== null && typeof event === 'object' && 'type' in event && event.type === 'exposure'
    && 'experiment' in event && typeof event.experiment === 'string' && 'phase' in event && typeof event.phase === 'number'
    && 'arm' in event && typeof event.arm === 'string'
    && 'policy' in event && typeof event.policy === 'string' && ['manual', 'viewport', 'pageview'].includes(event.policy)
}

export async function handleEvents<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, { options }: EndpointContext<TUser>): Promise<Response> {
  const runtime = options.runtime, proxy = runtime.proxyRuntime
  const clock = proxy.now ?? (() => new Date(Date.now()))
  const receipt = clock()
  const receivedAt = receipt.getTime()
  const unitCookie = readSignedUnit(req.headers, proxy, receivedAt)
  const visitorId = unitCookie?.unitId
  const issuedAtMs = unitCookie?.issuedAtMs
  const unitAgeMs = typeof issuedAtMs === 'number' ? (receivedAt >= issuedAtMs ? receivedAt - issuedAtMs : null) : issuedAtMs ?? null
  try {
    const request = new NextRequest(req.url ?? 'https://xp.invalid/', { headers: req.headers, method: req.method })
    const { allowed, source } = eventRequestContext(request, options.events?.origin ?? publicEventOrigin(req.payload.config?.serverURL))
    if (!allowed) {
      countDrop(req.payload, originDrops, receivedAt)
      return accepted()
    }
    // API paths bypass the proxy: re-check consent even when a stale signed cookie exists.
    try { if (proxy.cookie.consent?.(request) === false) return accepted() } catch { return accepted() }
    const limit = options.events?.rateLimit
    if (visitorId && limit !== false && await limit?.({ req, unitId: visitorId, unitType: 'visitor' }) !== true) return accepted()
    // Payload and the host runtime verify sessions server-side. The page URL below
    // supplies targeting attributes only, so it can never select a user identity.
    let user = (req.user ?? null) as TUser | null
    let sessionUnresolved = false
    if (!user && runtime.getUser) {
      try { user = await runtime.getUser() } catch (error) {
        if (!visitorId) throw error
        sessionUnresolved = true
        logSessionLookupError(req.payload, error)
      }
    }
    const useProxySession = !user && !runtime.getUser
    let requestUnit: Awaited<ReturnType<NonNullable<typeof proxy.getUnit>>> | undefined
    if (useProxySession) {
      try { requestUnit = await proxy.getUnit?.(request) } catch (error) {
        if (!visitorId) throw error
        sessionUnresolved = true
        logSessionLookupError(req.payload, error)
      }
    }
    const userId = user ? runtime.userIdOf(user) : requestUnit?.sessionUnknown ? undefined : requestUnit?.userId
    if (!visitorId) {
      if (!userId) return Response.json({ errors: [{ code: 'unauthenticated', message: 'A valid visitor cookie or signed-in session is required' }] } satisfies ErrorEnvelope, { status: 401 })
      if (limit !== false && await limit?.({ req, unitId: userId, unitType: 'user' }) !== true) return accepted()
    }
    const events = await readEvents(req.body, options.events?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES)
    const cached = await serverManifest(proxy)
    if (!cached) return accepted()
    const unit = source || !useProxySession ? await proxy.getUnit?.(source ?? request) : requestUnit
    // The beacon URL is an API route, not the page whose content was rendered.
    // A referrer supplies page context only, never an identity or an assigned arm.
    const serverAttributes = userId && !user ? { loggedIn: true } : runtime.attributesOf(user)
    const attributes = requestAttributes({ ...unit?.attributes, ...serverAttributes } as Attributes, source?.nextUrl.pathname)
    const unresolvedStaff = Boolean(options.attributeKeys?.staff && !user
      && (sessionUnresolved || unit?.sessionUnknown || requestUnit?.sessionUnknown))
    const exec = events.some(isExposure) ? pooledExecutor(req.payload) : undefined
    // A manual pause removes the entry at commit. Recheck committed routing state
    // before accepting exposures even while the request caches still serve it.
    const committed = exec && await readManifestRow(exec).then(row => row?.manifest, error => {
      try { req.payload.logger.error({ err: safeError(error) }, 'Experiments: committed exposure state unavailable') } catch { /* Logging must never affect the request. */ }
      return undefined
    })
    const manifest = committed ?? cached
    const validatedAt = clock()
    const sessionUnknown = sessionUnresolved || requestUnit?.sessionUnknown === true
    let droppedInactiveExposure = false
    const cohortEntries = new Set<(typeof manifest.experiments)[number]>()
    const eligibleEvents = events.filter(event => {
      if (!isExposure(event)) return true
      const entry = committed && committed.experiments.find(exp => exp.slug === event.experiment)
      if (entry && isEntryActive(entry, receipt) && isEntryActive(entry, validatedAt)) {
        if (entry.cohorts?.length && event.phase === entry.phase && event.policy === entry.exposurePolicy) cohortEntries.add(entry)
        return true
      }
      droppedInactiveExposure = true
      return false
    })
    if (droppedInactiveExposure) countDrop(req.payload, inactiveDrops, receivedAt)
    const ids = { visitorId, userId }
    const keysToResolve = cohortEntries.size ? cohortKeysToResolve({ ...manifest, experiments: [...cohortEntries] },
      ids, attributes, { now: validatedAt, sessionUnknown }) : []
    const cohorts = keysToResolve.length ? await resolveServerCohorts(req.payload, { ...ids, keys: keysToResolve }) : undefined
    const assignmentAt = keysToResolve.length ? clock() : validatedAt
    const cohortRejected = new Set<string>()
    const assignments = assign(manifest, ids, attributes, {
      now: assignmentAt, method: req.method, sessionUnknown, cohorts,
      onCohortIneligible: slug => cohortRejected.add(slug),
      staff: requestUnit?.attributes.staff === true || unit?.attributes.staff === true || attributes.staff === true,
      bot: isBot(req.headers.get('user-agent')), preview: isPreview(request),
    })
    if (unresolvedStaff) for (const assignment of Object.values(assignments.bySlug)) assignment.exposable = false
    const keys = events.some(event => event && typeof event === 'object' && 'eventName' in event && validClickSource(event.eventName)) ? await clickKeys(req.payload) : undefined
    // Age measures arrival. Keep attribution at the time the round was validated.
    const rows = eventRows(eligibleEvents, manifest, assignments, options, visitorId, userId, validatedAt.toISOString(), unitAgeMs, attributes, keys,
      unresolvedStaff ? undefined : cohortRejected)
    // §7.8 events insert / assignment lookup exception: pooled SQL,
    // no Local API calls (and hence no implicit overrideAccess defaults).
    if (rows.length) await insertEvents(exec ?? pooledExecutor(req.payload), rows, message => req.payload.logger.error(message))
  } catch (error) {
    if (error instanceof EventsBodyError) return Response.json({ errors: [{ code: error.code, message: error.message }] } satisfies ErrorEnvelope, { status: error.status })
    try { req.payload.logger.error({ err: safeError(error) }, 'Experiments: events endpoint failed') } catch { /* Logging must never affect the request. */ }
  }
  return accepted()
}
