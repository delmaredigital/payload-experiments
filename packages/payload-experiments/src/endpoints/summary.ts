import type { PayloadRequest } from 'payload'
import { BLOCK_SLOTS } from '../blocks/model.js'
import type { EndpointContext, SummaryResponse } from '../types/endpoints.js'
import { checkStart, type StartExperiment } from '../transitions/checkStart.js'
import type { BlockPlacement } from '../transitions/placements.js'
import type { ArmSlot } from '../types/puck.js'
import { loadStartInputsBatch } from '../transitions/preflightData.js'
import { readSnapshots, resultsError } from './results.js'
import { experimentId } from './routeId.js'
import { sanitizeReadinessDetail } from './sanitizeReadinessDetail.js'
import { currentRoundTiming } from '../db/snapshots.js'
import { pooledExecutor } from '../db/executor.js'
import { hasRoundTiming, publicRoundTiming } from '../schedule/roundTime.js'
import { wordSnapshotVerdict } from '../results/verdictWording.js'
import type { DocId } from '../types/contracts.js'

/** Use the batch scan's saved drafts. As in preflight, every matching block on
 * a page in the affected language needs content before suggesting publication. */
function draftReadySlots(placements: BlockPlacement[]) {
  const location = (row: BlockPlacement) => JSON.stringify([row.collection, String(row.id), row.locale])
  const filledInDraft = new Map<string, readonly ArmSlot[]>()
  for (const row of placements) {
    if (row.published) continue
    const id = location(row)
    const filled = filledInDraft.get(id) ?? BLOCK_SLOTS
    filledInDraft.set(id, filled.filter(slot => row.slots[slot] > 0))
  }
  return BLOCK_SLOTS.filter(slot => {
    const affected = placements.filter(row => row.published && !(row.slots[slot] > 0))
    return affected.length > 0 && affected.every(row => filledInDraft.get(location(row))?.includes(slot))
  })
}

export async function handleSummary<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, { options }: EndpointContext<TUser>): Promise<Response> {
  let ids: string[]
  try {
    const url = new URL(req.url ?? 'http://localhost')
    // URLSearchParams tolerates malformed escapes; preserve the existing parse refusal.
    decodeURIComponent(url.search.replaceAll('+', ' '))
    const values = url.searchParams.getAll('ids')
    if (values.length === 0) return resultsError(400, 'invalid-body', 'Provide experiment ids')
    ids = values.flatMap(value => value.split(',')).map(id => id.trim()).filter(Boolean)
  } catch { return resultsError(400, 'invalid-body', 'Could not parse experiment ids') }
  if (ids.length > 100) return resultsError(422, 'too-many-ids', 'Request at most 100 experiments')
  if (ids.length === 0) return resultsError(422, 'invalid-ids', 'Experiment ids must be nonempty')
  const requested = ids.flatMap(key => {
    const id = experimentId(req, key)
    return id === undefined ? [] : [{ key, id }]
  })
  const uniqueIds = [...new Set(requested.map(({ id }) => id))]
  const snapshots = uniqueIds.length ? await readSnapshots(req, uniqueIds, { per: 'experiment' }) : []
  const timing = uniqueIds.length ? await currentRoundTiming(pooledExecutor(req.payload), uniqueIds) : []
  const experimentOf = (row: { experiment: unknown }) => String(row.experiment !== null && typeof row.experiment === 'object' ? (row.experiment as { id: DocId }).id : row.experiment)
  // The rounds of the stored results, read under the same results access, so the headline is
  // worded with the round's own version names exactly as the results page words it.
  const rounds = snapshots.length ? (await req.payload.find({ collection: 'xp-phases', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
    where: { experiment: { in: [...new Set(snapshots.map(row => row.experiment !== null && typeof row.experiment === 'object' ? row.experiment.id : row.experiment))] } },
    select: { experiment: true, phase: true, arms: true, endedAt: true } })).docs as unknown as Array<{ experiment: unknown; phase: number; endedAt?: string | null; arms?: Array<{ key: string; label?: string; kind?: string }> }> : []
  let manager: boolean | undefined
  const canManage = async () => manager ??= await (async () => {
    try { return await options.access.manage({ req }) === true } catch { return false }
  })()
  const response: SummaryResponse = Object.create(null)
  for (const { key, id } of requested) {
    const snapshot = snapshots.find(row => experimentOf(row) === String(id))?.snapshot
    const round = snapshot ? rounds.find(row => experimentOf(row) === String(id) && row.phase === snapshot.phase) : undefined
    const arms = Array.isArray(round?.arms) ? round.arms : []
    // No Refresh results button here: managers are pointed to the results page, readers to a manager.
    const headline = snapshot ? wordSnapshotVerdict(snapshot, { groups: arms.map(arm => ({ arm: arm.key, label: arm.label, kind: arm.kind })),
      controlLabel: arms.find(arm => arm.kind === 'control')?.label, ended: round?.endedAt != null,
      refresh: await canManage() ? 'results-page' : 'ask' }).headline : ''
    response[key] = snapshot ? { exposures: snapshot.exposures.total,
      days: snapshot.activeDays ?? Math.max(0, (Date.parse(snapshot.window.to) - Date.parse(snapshot.window.from)) / 86_400_000),
      verdict: { code: snapshot.verdict.code, headline },
      ...(snapshot.health ? { health: snapshot.health.slice(0, 100).map(item => {
        switch (item.code) {
          case 'placement-unchecked': return { code: item.code, detail: sanitizeReadinessDetail(item.code, item.detail) as typeof item.detail }
          case 'goal-in-some-versions': return { code: item.code, metricId: item.metricId, name: item.name.slice(0, 128) }
          case 'rapid-browser-events': return { code: item.code }
          case 'cohort-no-exposures': return { code: item.code }
          case 'paused-share': return { code: item.code, pausedDays: item.pausedDays }
          case 'schedule-population': return { code: item.code, summary: item.summary.slice(0, 512) }
          default: return { code: item.code, path: item.path.slice(0, 128) }
        }
      }) } : {}) } : { exposures: 0, days: 0, verdict: null }
    const current = timing.find(row => String(row.experiment) === String(id))
    if (current && hasRoundTiming(current)) response[key]!.timing = { phase: Number(current.phase), ...publicRoundTiming(current) }
  }
  try {
    if (uniqueIds.length && await canManage()) {
      const found = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: false, depth: 0, pagination: false, limit: uniqueIds.length, where: { id: { in: uniqueIds } } })
      const drafts = (found.docs as unknown as StartExperiment[]).filter(e => e.status === 'draft' || e.status === 'stopped')
      const inputs = await loadStartInputsBatch(req, options, drafts, true)
      for (const { key, id } of requested) {
        // Payload normalises numeric ids (for example 01 to 1); preserve the requested response key.
        const experiment = drafts.find(e => String(e.id) === String(id))
        if (!experiment) continue
        const input = inputs.get(String(experiment.id))
        try {
          const checks = input ? checkStart(input) : []
          response[key]!.ready = !!input && checks.every(check => check.ok)
          const next = checks.find(check => !check.ok && !check.warning)
          if (next) {
            const draftReady = next.code === 'empty-slot' && input?.placements ? draftReadySlots(input.placements) : undefined
            const detail = sanitizeReadinessDetail(next.code, next.detail, draftReady)
            response[key]!.next = { code: next.code, ...(detail === undefined ? {} : { detail }) }
          }
        }
        catch { response[key]!.ready = false }
      }
    }
  } catch { /* Readiness is optional; setup failures must not hide the verdicts. */ }
  return Response.json(response, { headers: { 'Cache-Control': 'no-store' } })
}
