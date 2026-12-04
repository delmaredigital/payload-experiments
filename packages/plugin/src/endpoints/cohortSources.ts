import type { PayloadRequest, Where } from 'payload'
import { latestCohortRounds } from '../db/cohorts.js'
import { reachesTarget } from '../cohorts/readinessData.js'
import { cohortRelationshipId } from '../cohorts/rule.js'
import { pooledExecutor } from '../db/executor.js'
import { LATE_BEACON_GRACE_MS, type ResultsPhase } from '../db/snapshots.js'
import { timestampMs } from '../results/aggregate.js'
import { COHORT_EDITOR } from '../testSurface/copy/cohorts.js'
import { displayStatus } from '../testSurface/labels.js'
import type { TestDocument } from '../testSurface/surface/testDocument.model.js'
import type { DocId, Status } from '../types/contracts.js'
import type { CohortSourceOption, CohortSourceRound, CohortSourcesResult, EndpointContext } from '../types/endpoints.js'
import { experimentId } from './routeId.js'
import { readSnapshots, resultsError, type SnapshotDocument } from './results.js'

const PAGE_SIZE = 20
const LIVE: Status[] = ['running', 'paused']
const PAST: Status[] = ['draft', 'stopped', 'decided', 'archived']

type Candidate = Pick<TestDocument, 'id' | 'name' | 'status' | 'unitType' | 'startedAt' | 'arms' | 'metrics'>
type PhaseRecord = Pick<ResultsPhase, 'phase' | 'startedAt' | 'endedAt' | 'arms' | 'metricDefinitions'> & { experiment: DocId }

function roundDates(start: ResultsPhase['startedAt'], end: ResultsPhase['endedAt']) {
  return { startedAt: new Date(timestampMs(start)).toISOString(),
    endedAt: end == null ? null : new Date(timestampMs(end)).toISOString(),
    closedAt: end == null ? null : new Date(timestampMs(end) + LATE_BEACON_GRACE_MS).toISOString() }
}

function roundVersions(arms: Candidate['arms'] | PhaseRecord['arms']): CohortSourceRound['arms'] {
  return arms.map(({ key, label, kind }) => ({ key: key as CohortSourceRound['arms'][number]['key'], label, kind }))
}

function snapshotEstimate({ computedAt, snapshot }: SnapshotDocument, round: CohortSourceRound): CohortSourceRound['estimate'] {
  return { computedAt, perArm: Object.fromEntries(round.arms.map(({ key }) => [key, {
    exposed: snapshot.exposures.perArm[key] ?? 0,
    converters: Object.fromEntries(snapshot.metrics.flatMap(metric => {
      const count = metric.unavailable === undefined ? metric.perArm.find(arm => arm.arm === key)?.converters : undefined
      return count === undefined ? [] : [[String(metric.metricId), count]]
    })),
  }])) }
}

async function frozenRounds(req: PayloadRequest, ids: DocId[]) {
  const { docs } = await req.payload.find({ collection: 'xp-phases', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
    where: { and: [{ experiment: { in: ids } }, { phaseKind: { equals: 'test' } }] }, sort: '-phase' })
  const roundsByTest = new Map<string, CohortSourceRound[]>()
  for (const record of (docs as unknown as PhaseRecord[]).sort((a, b) => b.phase - a.phase)) {
    const key = String(record.experiment)
    const rounds = roundsByTest.get(key) ?? []
    rounds.push({ phase: record.phase, ...roundDates(record.startedAt, record.endedAt), arms: roundVersions(record.arms),
      goals: record.metricDefinitions.map(({ metricId, name }) => ({ metricId, name })) })
    roundsByTest.set(key, rounds)
  }
  return roundsByTest
}

function metricIds(metrics: Candidate['metrics']) {
  return [metrics?.primary, ...metrics?.secondary ?? [], ...metrics?.guardrails ?? []].flatMap(value => {
    const id = cohortRelationshipId(value)
    return id == null ? [] : [id]
  })
}

async function currentRounds(req: PayloadRequest, candidates: Candidate[], latest: Awaited<ReturnType<typeof latestCohortRounds>>) {
  const goals = [...new Set(candidates.flatMap(doc => metricIds(doc.metrics)))]
  const names = new Map<string, string>()
  if (goals.length) {
    const { docs } = await req.payload.find({ collection: 'xp-metrics', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
      where: { id: { in: goals } }, select: { name: true } })
    for (const doc of docs) names.set(String(doc.id), String(doc.name))
  }
  const roundsByTest = new Map<string, CohortSourceRound[]>()
  const byId = new Map(candidates.map(doc => [String(doc.id), doc]))
  for (const round of latest) {
    const doc = byId.get(String(round.id))
    if (!doc) continue
    roundsByTest.set(String(doc.id), [{ phase: round.phase, ...roundDates(round.startedAt, round.endedAt), arms: roundVersions(doc.arms),
      goals: metricIds(doc.metrics).flatMap(metricId => {
        const name = names.get(String(metricId))
        return name === undefined ? [] : [{ metricId, name }]
      }),
    }])
  }
  return roundsByTest
}

async function optionsFor(req: PayloadRequest, candidates: Candidate[], canRead: boolean, now: number, latest?: Awaited<ReturnType<typeof latestCohortRounds>>) {
  if (!candidates.length) return []
  const rounds = canRead ? await frozenRounds(req, candidates.map(doc => doc.id)) : await currentRounds(req, candidates, latest ?? await latestCohortRounds(pooledExecutor(req.payload), candidates.map(doc => doc.id)))
  return candidates.flatMap(doc => {
    const available = rounds.get(String(doc.id))
    return available?.length ? [{ id: doc.id, name: doc.name, status: displayStatus(doc, now), unitType: doc.unitType, rounds: available }] : []
  })
}

async function addEstimates(req: PayloadRequest, sources: CohortSourceOption[]) {
  if (!sources.length) return
  const snapshots = await readSnapshots(req, sources.map(source => source.id))
  const byRound = new Map(snapshots.map(snapshot => [
    JSON.stringify([String(cohortRelationshipId(snapshot.experiment)), snapshot.phase]), snapshot,
  ]))
  for (const source of sources) {
    for (const round of source.rounds) {
      const snapshot = byRound.get(JSON.stringify([String(source.id), round.phase]))
      if (snapshot) round.estimate = snapshotEstimate(snapshot, round)
    }
  }
}

const selectCandidate = { name: true, status: true, unitType: true, startedAt: true, arms: { key: true, label: true, kind: true }, metrics: true } as const

/** Load saved choices directly so a previously chosen source is available even outside the search cap. */
export async function savedCohortSources<TUser extends { id: DocId }>(req: PayloadRequest, options: EndpointContext<TUser>['options'], ids: string[]) {
  const wanted = ids.flatMap(id => {
    const stored = experimentId(req, id)
    return stored === undefined ? [] : [stored]
  })
  if (!wanted.length) return []
  const canRead = (await (options.access.readResults ?? options.access.manage)({ req })) === true
  const { docs } = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
    where: { id: { in: wanted } }, select: selectCandidate })
  const sources = await optionsFor(req, docs as unknown as Candidate[], canRead, Date.now())
  if (canRead) await addEstimates(req, sources)
  return sources
}

export async function handleCohortSources<TUser extends { id: DocId }>(req: PayloadRequest, { options }: EndpointContext<TUser>): Promise<Response> {
  const url = new URL(req.url ?? 'http://localhost')
  const q = url.searchParams.get('q') ?? ''
  const rawExclude = url.searchParams.get('exclude')
  const exclude = rawExclude == null ? undefined : experimentId(req, rawExclude, 'query')
  if (url.searchParams.getAll('q').length > 1 || url.searchParams.getAll('exclude').length > 1
    || q.length > 100 || /[\x00-\x1f\x7f\ufffd]/.test(q)
    || rawExclude != null && (!rawExclude.trim() || rawExclude !== rawExclude.trim() || rawExclude.length > 128
      || /[\x00-\x20\x7f\ufffd,]/.test(rawExclude) || exclude === undefined)) {
    return resultsError(400, 'invalid-body', COHORT_EDITOR.invalidSearch)
  }

  const term = q.trim().replace(/[\\%_]/g, '\\$&')
  const canRead = (await (options.access.readResults ?? options.access.manage)({ req })) === true
  const now = Date.now()
  const dependencies = new Map<string, string[]>()
  const exec = pooledExecutor(req.payload)
  const selected: Candidate[] = []
  const latest: Awaited<ReturnType<typeof latestCohortRounds>> = []
  for (const statuses of [LIVE, PAST]) {
    if (selected.length === PAGE_SIZE) break
    const and: Where[] = [{ status: { in: statuses } }]
    if (term) and.push({ or: [{ name: { contains: term } }, { slug: { contains: term } }] })
    if (exclude !== undefined) and.push({ id: { not_equals: exclude } })
    const { docs } = await req.payload.find({ collection: 'xp-experiments', req, overrideAccess: false, depth: 0, pagination: false, limit: 0,
      where: { and }, select: selectCandidate })
    const candidates = new Map((docs as unknown as Candidate[]).map(doc => [String(doc.id), doc]))
    const rounds = await latestCohortRounds(exec, [...candidates.values()].map(doc => doc.id))
    rounds.sort((a, b) => timestampMs(b.startedAt) - timestampMs(a.startedAt) || String(a.id).localeCompare(String(b.id)))
    for (const round of rounds) {
      if (selected.length === PAGE_SIZE) break
      const doc = candidates.get(String(round.id))
      if (!doc || exclude !== undefined && await reachesTarget(exec, String(doc.id), String(exclude), dependencies)) continue
      selected.push(doc)
      latest.push(round)
    }
  }
  const docs = await optionsFor(req, selected, canRead, now, latest)
  if (canRead) await addEstimates(req, docs)
  return Response.json({ docs } satisfies CohortSourcesResult, { headers: { 'Cache-Control': 'private, no-store' } })
}
