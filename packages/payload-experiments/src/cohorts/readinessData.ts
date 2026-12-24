import { Forbidden, NotFound, type PayloadRequest } from 'payload'
import type { ResolvedOptions } from '../types/contracts.js'
import type { StartExperiment } from '../transitions/checkStart.js'
import { findStartDocuments } from '../transitions/startReads.js'
import { cohortDependencies, hasExposure, readCohortSource, type CohortSource } from '../db/cohorts.js'
import { raceDeadline, type Executor } from '../db/executor.js'
import { isCohortRule, readCohortRule, type FrozenCohortRule } from './rule.js'
import { cohortExposureQuery } from './build.js'
import { DAY_MS } from '../schedule/roundTime.js'
import { cohortKey } from './key.js'
import type { CohortFacts } from './readiness.js'

/** A detached Local API request must retain Fetch prototype properties for
 * host access callbacks and get its own Payload data loader. */
export function cohortReadRequest(req: PayloadRequest): PayloadRequest {
  const detached = { ...req, headers: req.headers, url: req.url, method: req.method, signal: req.signal,
    context: { ...req.context }, transactionID: undefined }
  const { payloadDataLoader: _loader, ...read } = detached
  return read as PayloadRequest
}

export async function reachesTarget(exec: Executor, source: string, target: string, dependencies = new Map<string, string[]>()): Promise<boolean> {
  const pending = [source]
  const visited = new Set<string>()
  while (pending.length) {
    const id = pending.pop()!
    if (id === target) return true
    if (visited.has(id)) continue
    visited.add(id)
    let edges = dependencies.get(id)
    if (!edges) {
      edges = await cohortDependencies(exec, id)
      dependencies.set(id, edges)
    }
    for (const edge of edges) pending.push(edge)
  }
  return false
}

export async function loadCohortFacts(req: PayloadRequest, exec: Executor, experiment: StartExperiment,
  options: Pick<ResolvedOptions, 'cohorts' | 'events'>, system: boolean, now: Date, deadline?: number): Promise<CohortFacts> {
  const proxyLookup = options.cohorts?.proxyLookup === true
  const facts: CohortFacts = { proxyLookup, now, cutoff: new Date(+now - (options.events?.retentionDays ?? 180) * DAY_MS), rules: new Map() }
  if (!proxyLookup) return facts
  const dependencies = new Map<string, string[]>()
  const target = String(experiment.id)
  for (const [index, row] of (experiment.targeting ?? []).entries()) {
    const rule = readCohortRule(row)
    if (!rule || rule.experiment === target) continue
    // An access refusal must not roll back an enclosing Start transaction.
    const detachedReq = cohortReadRequest(req)
    const read = async () => {
      try {
        const result = await findStartDocuments(detachedReq, { collection: 'xp-experiments', depth: 0, limit: 1,
          where: { id: { equals: rule.experiment } } }, system)
        return result.docs[0]
      } catch (error) {
        if (error instanceof Forbidden || error instanceof NotFound || ['Forbidden', 'NotFound'].includes((error as Error | undefined)?.name ?? '')) return undefined
        throw error
      }
    }
    const visible = deadline === undefined ? await read() : await raceDeadline(deadline, read)
    if (!visible) continue
    const source = await readCohortSource(exec, visible.id, rule.phase)
    const cycle = await reachesTarget(exec, String(visible.id), target, dependencies)
    const exposed = source ? await hasExposure(exec, cohortExposureQuery(source.phase, now)) : false
    facts.rules.set(index, { source, sourceName: typeof visible.name === 'string' ? visible.name : undefined, cycle, hasExposure: exposed })
  }
  return facts
}

/** Called only after the readiness checks have passed on these facts. */
export function freezeCohortTargeting(experiment: StartExperiment, facts: CohortFacts) {
  const rules: FrozenCohortRule[] = []
  const sources = new Map<string, CohortSource>()
  const targeting = (experiment.targeting ?? []).map((row, index) => {
    if (!isCohortRule(row)) return row
    const rule = readCohortRule(row)!
    const source = facts.rules.get(index)!.source!
    const resolved = { ...rule, experiment: String(source.phase.experiment), phase: source.phase.phase, arms: [...rule.arms].sort() }
    const frozen = { ...resolved, key: cohortKey(resolved) }
    rules.push(frozen)
    sources.set(frozen.key, source)
    return frozen
  })
  return { targeting, rules, sources }
}
