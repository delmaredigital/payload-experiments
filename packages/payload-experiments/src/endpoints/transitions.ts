import { buildCohortsNow } from '../transitions/buildCohorts.js'
import type { PayloadRequest } from 'payload'
import type { EndpointContext, ErrorEnvelope, RefusalCode } from '../types/endpoints.js'
import { XpRefusal } from '../errors.js'
import { start } from '../transitions/start.js'
import { allocate } from '../transitions/allocate.js'
import { addMetric } from '../transitions/addMetric.js'
import { stop } from '../transitions/stop.js'
import { pauseExperiment } from '../transitions/pause.js'
import { resumeExperiment } from '../transitions/resume.js'
import { rescheduleExperiment } from '../transitions/reschedule.js'
import { cancelSchedule } from '../transitions/cancelSchedule.js'
import { decide } from '../transitions/decide.js'
import { releaseHoldout } from '../transitions/releaseHoldout.js'
import { releasePages } from '../transitions/releasePages.js'
import { dismissContentEntry } from '../transitions/dismissContentEntry.js'
import { restoreContentEntry } from '../transitions/restoreContentEntry.js'
import { makeContent } from '../transitions/makeContent.js'
import { archive } from '../transitions/archive.js'
import type { AddMetricBody, AllocateBody, ArchiveBody, DecideBody, PauseBody, RescheduleBody, RoundBody } from '../types/endpoints.js'
import { routeId } from './routeId.js'

const invalidBody = () => Response.json({ errors: [{ code: 'invalid-body', message: 'Enter a valid request body.' }] } satisfies ErrorEnvelope, { status: 400 })
async function body(req: PayloadRequest): Promise<Record<string, unknown> | null> {
  try {
    if (!req.body && !req.data) return {}
    // An empty body (Content-Length: 0) means no options, not a malformed request.
    const text = req.data === undefined ? await req.text!() : ''
    const value: unknown = req.data ?? (text.trim() ? JSON.parse(text) : {})
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch { return null }
}
const only = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key))
const validPhase = (phase: unknown) => phase === undefined || typeof phase === 'number' && Number.isSafeInteger(phase) && phase >= 0
const conflictCodes = new Set<RefusalCode>(['round-changed', 'cohort-build-timeout', 'not-live', 'not-pausable', 'paused', 'schedule-started', 'occupied-in-range'])
async function respond(req: PayloadRequest, action: (id: string | number) => Promise<unknown>) {
  const id = routeId(req)
  if (id === undefined) return Response.json({ errors: [{ code: 'not-found', message: 'Experiment not found' }] } satisfies ErrorEnvelope, { status: 404 })
  try { return Response.json(await action(id), { headers: { 'Cache-Control': 'no-store' } }) }
  catch (cause) {
    if (cause instanceof XpRefusal) return Response.json({ errors: [{ code: cause.code, message: cause.message, ...(cause.detail === undefined ? {} : { detail: cause.detail }) }] } satisfies ErrorEnvelope, { status: cause.status === 409 && !conflictCodes.has(cause.code) ? 422 : cause.status })
    throw cause
  }
}
export async function handleStart<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['phase']) || !validPhase(value.phase)) return invalidBody()
  return respond(req, id => start(req, { ...value as RoundBody, experimentId: id, options: ctx.options }))
}
export async function handleBuildCohorts<TUser extends { id: string | number }>(req: PayloadRequest, ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, [])) return invalidBody()
  return respond(req, id => buildCohortsNow(req, id, ctx.options))
}
export async function handleAllocate<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, _ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['allocation', 'phase']) || !validPhase(value.phase)
    || typeof value.allocation !== 'number' || !Number.isInteger(value.allocation) || value.allocation < 1 || value.allocation > 100) return invalidBody()
  return respond(req, id => allocate(req, { ...value as AllocateBody, experimentId: id }))
}
export async function handleAddMetric<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['metric', 'role', 'phase']) || !validPhase(value.phase)
    || !(typeof value.metric === 'string' && value.metric.trim() || typeof value.metric === 'number' && Number.isSafeInteger(value.metric))
    || value.role !== 'secondary' && value.role !== 'guardrail') return invalidBody()
  return respond(req, id => addMetric(req, { ...value as AddMetricBody, experimentId: id, options: ctx.options }))
}
export async function handleStop<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, _ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['phase']) || !validPhase(value.phase)) return invalidBody()
  return respond(req, id => stop(req, { ...value as RoundBody, experimentId: id }))
}
export async function handlePause(req: PayloadRequest): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['reason', 'phase']) || !validPhase(value.phase)
    || value.reason !== undefined && (typeof value.reason !== 'string' || value.reason.length > 500)) return invalidBody()
  return respond(req, id => pauseExperiment(req, id, value as PauseBody))
}
export async function handleResume(req: PayloadRequest): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['phase']) || !validPhase(value.phase)) return invalidBody()
  return respond(req, id => resumeExperiment(req, id, value as RoundBody))
}
export async function handleReschedule(req: PayloadRequest): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['endAt', 'phase']) || !validPhase(value.phase)
    || value.endAt !== null && (typeof value.endAt !== 'string' || !Number.isFinite(Date.parse(value.endAt)))) return invalidBody()
  return respond(req, id => rescheduleExperiment(req, id, value as RescheduleBody))
}
export async function handleCancelSchedule(req: PayloadRequest): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['phase']) || !validPhase(value.phase)) return invalidBody()
  return respond(req, id => cancelSchedule(req, id, value as RoundBody))
}
export async function handleDecide<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, _ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['winnerArm', 'note', 'confirmation', 'phase']) || !validPhase(value.phase) || typeof value.winnerArm !== 'string'
    || value.note !== undefined && typeof value.note !== 'string' || value.confirmation !== undefined && typeof value.confirmation !== 'string') return invalidBody()
  return respond(req, id => decide(req, { ...value as DecideBody, experimentId: id }))
}
export async function handleReleaseHoldout<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, _ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['phase']) || !validPhase(value.phase)) return invalidBody()
  return respond(req, id => releaseHoldout(req, { ...value as RoundBody, experimentId: id }))
}
export async function handleMakeContent<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['phase']) || !validPhase(value.phase)) return invalidBody()
  return respond(req, id => makeContent(req, { ...value as RoundBody, experimentId: id, options: ctx.options }))
}
export async function handleReleasePages<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, _ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['phase']) || !validPhase(value.phase)) return invalidBody()
  return respond(req, id => releasePages(req, { ...value as RoundBody, experimentId: id }))
}
export async function handleDismissContentEntry<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, _ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['collection', 'id']) || typeof value.collection !== 'string' || !value.collection.trim()
    || !(typeof value.id === 'string' && value.id.trim() || typeof value.id === 'number' && Number.isSafeInteger(value.id))) return invalidBody()
  const collection = value.collection, id = value.id as string | number
  return respond(req, experimentId => dismissContentEntry(req, { experimentId, collection, id }))
}
export async function handleRestoreContentEntry<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, _ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['collection', 'id']) || typeof value.collection !== 'string' || !value.collection.trim()
    || !(typeof value.id === 'string' && value.id.trim() || typeof value.id === 'number' && Number.isSafeInteger(value.id))) return invalidBody()
  const collection = value.collection, id = value.id as string | number
  return respond(req, experimentId => restoreContentEntry(req, { experimentId, collection, id }))
}
export async function handleArchive<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, _ctx: EndpointContext<TUser>): Promise<Response> {
  const value = await body(req)
  if (!value || !only(value, ['mode', 'confirmation', 'phase']) || !validPhase(value.phase) || !['stopped', 'after-content', 'discard', 'hard-coded'].includes(value.mode as string)
    || value.confirmation !== undefined && typeof value.confirmation !== 'string') return invalidBody()
  return respond(req, id => archive(req, { ...value as ArchiveBody, experimentId: id }))
}
