import { cohortRelationshipId, readCohortRule } from '../cohorts/rule.js'
import { cohortRuleSummary } from '../testSurface/copy/cohorts.js'
import { withCohortExitDefault, type SnapshotWithLegacyExposures } from '../results/snapshot.js'
import type { PayloadRequest } from 'payload'
import type { EndpointContext, ErrorEnvelope, ResultsResponse, RefusalCode, PhaseSummary } from '../types/endpoints.js'
import type { DocId } from '../types/contracts.js'
import type { ResultsPhase } from '../db/snapshots.js'
import { resultsMetadata, newestSnapshotIds } from '../db/snapshots.js'
import { pooledExecutor } from '../db/executor.js'
import { routeId } from './routeId.js'
import { isClickSource } from '../goals/key.js'
import { browserWritableMetric } from '../events/writable.js'
import { publicRoundTiming } from '../schedule/roundTime.js'

const headers = { 'Cache-Control': 'no-store' }
export function resultsError(status: number, code: RefusalCode, message: string): Response {
  return Response.json({ errors: [{ code, message }] } satisfies ErrorEnvelope, { status, headers })
}

export type SnapshotDocument = { id: DocId; experiment: DocId | { id: DocId }; phase: number; computedAt: string; snapshot: SnapshotWithLegacyExposures }
export async function readSnapshots(req: PayloadRequest, ids: DocId[], { per = 'phase', decisionId, seriesPhase }: {
  per?: 'phase' | 'experiment'; decisionId?: DocId | null; seriesPhase?: number
} = {}): Promise<SnapshotDocument[]> {
  const snapshotIds = seriesPhase === undefined ? await newestSnapshotIds(pooledExecutor(req.payload), ids, per) : []
  if (decisionId != null && !snapshotIds.some(id => String(id) === String(decisionId))) snapshotIds.push(decisionId)
  if (seriesPhase === undefined && snapshotIds.length === 0) return []
  const { docs } = await req.payload.find({ collection: 'xp-results-snapshots', req, overrideAccess: false, depth: 0,
    pagination: false, limit: seriesPhase === undefined ? snapshotIds.length : 0, sort: '-computedAt',
    where: seriesPhase === undefined ? { id: { in: snapshotIds } }
      : { and: [{ experiment: { in: ids } }, { phase: { equals: seriesPhase } }] } })
  return (docs as unknown as SnapshotDocument[])
    .sort((a, b) => Date.parse(b.computedAt) - Date.parse(a.computedAt) || String(b.id).localeCompare(String(a.id), undefined, { numeric: true }))
}

async function readAudienceSummaries(req: PayloadRequest, records: ResultsPhase[], canManage: () => Promise<boolean>) {
  const rulesByRound = records.map(record => (record.targeting ?? []).flatMap(row => {
    const rule = readCohortRule(row)
    return rule ? [rule] : []
  }))
  const rules = rulesByRound.flat()
  if (!rules.length) return []
  const ids = [...new Set(rules.map(rule => rule.experiment))]
  const sources = await req.payload.find({ collection: 'xp-phases', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
    where: { and: [{ experiment: { in: ids } }, { phaseKind: { equals: 'test' } }, { phase: { in: [...new Set(rules.flatMap(rule => typeof rule.phase === 'number' ? [rule.phase] : []))] } }] },
    select: { experiment: true, phase: true, arms: true, metricDefinitions: true } })
  const sourceByRound = new Map((sources.docs as unknown as Array<ResultsPhase & { experiment: DocId }>).map(source => [
    JSON.stringify([String(cohortRelationshipId(source.experiment)), source.phase]), source,
  ]))
  const names = new Map<string, string>()
  if (await canManage()) {
    const { docs } = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
      where: { id: { in: ids } }, select: { name: true } })
    for (const doc of docs) if (typeof doc.name === 'string') names.set(String(doc.id), doc.name)
  }
  return rulesByRound.map(entries => entries.map(rule => {
    const source = sourceByRound.get(JSON.stringify([rule.experiment, rule.phase]))
    return cohortRuleSummary(rule, { experiment: names.get(rule.experiment),
      arms: source && Object.fromEntries(source.arms.map(arm => [arm.key, arm.label])),
      goal: source?.metricDefinitions.find(goal => String(goal.metricId) === rule.goal?.metricId)?.name,
    })
  }))
}

export async function handleResults<TUser extends { id: string | number } = { id: string | number }>(req: PayloadRequest, { options }: EndpointContext<TUser>): Promise<Response> {
  const id = routeId(req)
  if (id === undefined) return resultsError(404, 'not-found', 'Experiment not found')
  const params = new URL(req.url ?? 'http://localhost').searchParams
  const selected = params.get('phase')
  if (selected !== null && (!/^\d+$/.test(selected) || !Number.isSafeInteger(Number(selected)) || Number(selected) < 1)) return resultsError(400, 'invalid-body', 'Choose a valid round')
  const metadata = await resultsMetadata(pooledExecutor(req.payload), id)
  if (!metadata) return resultsError(404, 'not-found', 'Experiment not found')
  const { docs } = await req.payload.find({ collection: 'xp-phases', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
    where: { experiment: { equals: id } }, sort: 'phase' })
  const records = (docs as unknown as ResultsPhase[]).sort((a, b) => a.phase - b.phase)
  const cohortSummaries = await readAudienceSummaries(req, records, async () => {
    try { return (await options.access.manage({ req })) === true } catch { return false }
  })
  const phases: PhaseSummary[] = records.map((record, index) => ({ phase: record.phase, phaseKind: record.phaseKind,
    startedAt: String(record.startedAt), endedAt: record.endedAt == null ? null : String(record.endedAt),
    ...publicRoundTiming(record),
    ...(cohortSummaries[index]?.length ? { cohortSummaries: cohortSummaries[index] } : {}),
    ...(record.phaseKind === 'test' && record.analysis?.plannedDurationDays != null
      ? { plannedDurationDays: record.analysis.plannedDurationDays } : {}),
    arms: record.arms.map(({ key, label, kind }) => ({ key, label, kind })),
    metrics: record.metricDefinitions.map(({ metricId, name, kind, role, source, browserWritable, resolvedCap, historyUnits, capNotice, direction }) => ({ metricId, name, kind, role,
      ...(direction === 'decrease' ? { direction } : {}),
      ...(isClickSource(source) ? { clickGoal: true as const } : {}),
      ...(browserWritable === true || browserWritableMetric(source, options) ? { browserWritable: true as const } : {}),
      ...(resolvedCap === undefined ? {} : { resolvedCap }), ...(historyUnits === undefined ? {} : { historyUnits }), ...(capNotice ? { capNotice } : {}),
    })),
  }))
  const snapshots = await readSnapshots(req, [id], { decisionId: metadata.snapshotId })
  const decision = metadata.snapshotId == null ? undefined : snapshots.find(snapshot => String(snapshot.id) === String(metadata.snapshotId))?.snapshot
  const phase = selected === null ? decision?.phase ?? (metadata.status === 'decided' ? records.filter(record => record.phaseKind === 'test').at(-1)?.phase : records.at(-1)?.phase) : Number(selected)
  if (selected !== null && !records.some(record => record.phase === phase)) return resultsError(404, 'not-found', 'Round not found')
  const snapshot = snapshots.find(snapshot => snapshot.phase === phase)?.snapshot ?? null
  const response: ResultsResponse = { experiment: { name: metadata.name ?? '', kind: metadata.kind, status: metadata.status },
    phases, snapshot: snapshot ? withCohortExitDefault(snapshot) : null,
    ...(decision ? { decisionSnapshot: withCohortExitDefault(decision) } : {}) }
  const decisionPhase = decision?.phase ?? records.filter(record => record.phaseKind === 'test').at(-1)?.phase
  if (typeof metadata.winnerArm === 'string' && metadata.winnerArm.length > 0 && decisionPhase !== undefined) {
    response.decision = { phase: decisionPhase, winnerArm: metadata.winnerArm }
  }
  if (params.get('series') === '1') {
    const series = phase === undefined ? [] : await readSnapshots(req, [id], { seriesPhase: phase })
    response.series = series.reverse().flatMap(({ snapshot, computedAt }) =>
      snapshot.metrics.flatMap(metric => metric.comparisons.map(comparison => ({ computedAt, metricId: metric.metricId, arm: comparison.arm, lift: comparison.lift, ci: comparison.ciAdjusted }))))
  }
  return Response.json(response, { headers })
}
