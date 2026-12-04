import type { PayloadRequest } from 'payload'
import type { DocId, Status } from '../types/contracts.js'
import type { PauseAttribution } from '../types/endpoints.js'
import { collectionIDType } from './routeId.js'

type TestPause = { id: DocId; status: Status; pausedAt?: string | null; pausedBy?: string | null }

/** Resolve only the host's configured title, through the viewing manager's access. */
export async function readPauseAttributions(req: PayloadRequest, tests: readonly TestPause[]) {
  const paused = tests.filter((test): test is TestPause & { pausedBy: string } =>
    test.status === 'paused' && typeof test.pausedBy === 'string' && test.pausedBy.length > 0)
  const ids = [...new Set(paused.map(test => test.pausedBy))]
  const [id] = ids
  const attributions = new Map<string, PauseAttribution>()
  const collection = req.payload.config.admin?.user
  if (!id || !collection) return attributions
  const config = req.payload.config.collections.find(entry => entry.slug === collection)
  if (!config) return attributions
  const title = config.admin?.useAsTitle
  const field = title && title !== 'id' ? title : 'email'
  const select = { [field]: true } as const
  const userIds = collectionIDType(req, collection) === 'number' ? ids.map(Number).filter(Number.isFinite) : ids
  const [userId] = userIds
  if (userId === undefined) return attributions
  try {
    // A single test can use collection read rules that depend on the requested user id.
    const { docs } = userIds.length === 1
      ? { docs: [await req.payload.findByID({ collection, id: userId, req, overrideAccess: false, depth: 0, select, disableErrors: true })] }
      : await req.payload.find({ collection, req, overrideAccess: false, depth: 0, select,
        pagination: false, limit: 0, where: { id: { in: userIds } } })
    const names = new Map(docs.flatMap(doc => {
      if (!doc) return []
      const value = doc[field]
      return typeof value === 'string' && value.trim() ? [[String(doc.id), value.trim()] as const] : []
    }))
    for (const test of paused) {
      const name = names.get(test.pausedBy)
      if (name) attributions.set(String(test.id), { name, pausedAt: test.pausedAt ?? null })
    }
  } catch { /* An unavailable user title is optional pause detail. */ }
  return attributions
}

/** Supply every paused list row with at most one host user collection read. */
export async function handlePausedBy(req: PayloadRequest): Promise<Response> {
  const { docs } = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: false, depth: 0,
    pagination: false, limit: 0, where: { status: { equals: 'paused' } }, select: { status: true, pausedAt: true, pausedBy: true } })
  const attributions = await readPauseAttributions(req, docs as unknown as TestPause[])
  return Response.json(Object.fromEntries(attributions), { headers: { 'Cache-Control': 'private, no-store' } })
}
