import type { ResolvedOptions, UnitType } from '../types/contracts.js'
import { XpAnalysisError } from '../errors.js'
import { identityRows, metricEventRows } from '../db/results.js'
import { raceDeadline, type Executor } from '../db/executor.js'
import type { ResultsPhase } from '../db/snapshots.js'
import { DAY_MS } from '../schedule/roundTime.js'
import { perUnitValues, timestampMs, type ExposedUnit, type MetricEvent } from './aggregate.js'
import { creditUserEvents, eligibleIdentityLinks } from './identityCredit.js'

/** Attribution uses all exposed units before an audience selects source arms. */
export async function unitValueContext(exec: Executor, unitType: UnitType, units: ReadonlyMap<string, ExposedUnit>) {
  const ids = [...units.keys()]
  const identities = unitType === 'visitor' ? await identityRows(exec, { anonymousIds: ids }) : []
  const userIds = [...new Set(identities.map(identity => identity.userId))]
  const linked = new Set(userIds)
  const identityConflicts = new Set<string>()
  const userByVisitor = new Map(identities.map(identity => [identity.anonymousId, identity.userId]))
  const linksByUser = new Map<string, typeof identities>()
  for (const identity of identities) {
    const links = linksByUser.get(identity.userId) ?? []
    links.push(identity)
    linksByUser.set(identity.userId, links)
  }
  // Last arm credited per user: enough to detect that a user's credited events span arms (a conflict).
  const creditedArms = new Map<string, string>()
  const noteCredit = (userId: string, unitId: string) => {
    const arm = units.get(unitId)?.arm
    if (arm === undefined) return
    const previous = creditedArms.get(userId)
    if (previous !== undefined && previous !== arm) identityConflicts.add(userId)
    creditedArms.set(userId, arm)
  }
  const credit = (events: Array<MetricEvent & { userId?: string | null }>, userKeyed: boolean): MetricEvent[] => {
    if (unitType === 'user') return events.map(event => ({ ...event, unitId: event.userId ?? event.unitId }))
    // §8.3's earliest exposed linked visitor applies only when the event has no
    // exposed unit of its own. A visitor-keyed event stays on its own exposed
    // browser even if an earlier linked browser saw another arm or is ineligible.
    const direct = userKeyed ? [] : events.filter(event => units.has(event.unitId) || event.userId == null || !linked.has(event.userId))
    const userEvents = events.filter(event => userKeyed || !units.has(event.unitId) && event.userId != null && linked.has(event.userId))
      .map(event => ({ ...event, userId: String(event.userId ?? event.unitId) }))
    const credited = creditUserEvents(units, identities, userEvents, userId => identityConflicts.add(userId)).events
    for (const event of direct) if (event.userId != null && linked.has(event.userId)) {
      noteCredit(event.userId, event.unitId)
      // Keep the eligible-link diagnostic when direct credit bypasses the helper.
      const arms = new Set(eligibleIdentityLinks(linksByUser.get(event.userId)!, event.ts).map(link => units.get(link.anonymousId)!.arm))
      arms.add(units.get(event.unitId)!.arm)
      if (arms.size > 1) identityConflicts.add(event.userId)
    }
    for (const event of credited) noteCredit(userByVisitor.get(event.unitId)!, event.unitId)
    return [...direct, ...credited]
  }
  return { ids, identities, userIds, identityConflicts, credit }
}

type MetricRead = Awaited<ReturnType<typeof readUnitMetricEvents>>

/** Shared conversion and identity attribution for results and cohort membership. */
export async function readUnitMetricEvents(exec: Executor, {
  phase, unitType, units, context, definition, options, to, deadline, includePrePeriod = false, readAge = false,
}: {
  phase: ResultsPhase; unitType: UnitType; units: ReadonlyMap<string, ExposedUnit>; context: Awaited<ReturnType<typeof unitValueContext>>
  definition: ResultsPhase['metricDefinitions'][number]; options: Pick<ResolvedOptions, 'eventSources' | 'metricSources'>; to: Date; deadline: number
  includePrePeriod?: boolean; readAge?: boolean
}) {
  const { ids, userIds, credit } = context
  const kind = definition.kind
  const windowHours = phase.analysis.attributionWindowHours ?? definition.attributionWindowHours ?? 168
  const from = new Date([...units.values()].reduce((earliest, unit) => Math.min(earliest, +unit.firstTs), timestampMs(phase.startedAt)))
  const storedEvents = definition.source.startsWith('events:') || definition.source.startsWith('click:')
  if (storedEvents) {
    const eventName = definition.source.startsWith('click:') ? definition.source : definition.source.slice(7)
    if (!definition.source.startsWith('click:') && !options.eventSources?.some(source => source.name === eventName)) throw new XpAnalysisError('source-unavailable')
    const read = async (start: Date) => {
      if (unitType === 'user') return metricEventRows(exec, { eventName, userIds: ids, from: start, to, readAge })
      const direct = await metricEventRows(exec, { eventName, unitIds: ids, from: start, to, readAge, forVisitors: true })
      const signedIn = await metricEventRows(exec, { eventName, userIds, from: start, to, readAge, forVisitors: true })
      // The two lookups overlap when a linked user's own browser was exposed.
      return [...direct, ...signedIn.filter(event => !units.has(event.unitId))]
    }
    const start = includePrePeriod ? new Date(+from - 14 * DAY_MS) : from
    return { events: credit(await read(start), false), source: undefined, userKeyed: false, kind, windowHours }
  }
  const source = options.metricSources?.find(source => source.id === definition.source)
  if (!source || source.kind !== kind || definition.keyedBy && source.keyedBy !== definition.keyedBy) throw new XpAnalysisError('source-unavailable')
  const userKeyed = source.keyedBy === 'user' && unitType === 'visitor'
  if (unitType === 'user' && source.keyedBy !== 'user') throw new XpAnalysisError('unit-type-unavailable')
  const sourceIds = userKeyed ? userIds : ids
  const events = credit(await raceDeadline(deadline, () => source.query({ from, to, unitIds: sourceIds })), userKeyed)
  return { events, source, userKeyed, kind, windowHours }
}

export function metricUnitValues(units: ReadonlyMap<string, ExposedUnit>, definition: ResultsPhase['metricDefinitions'][number],
  { events, kind, windowHours }: MetricRead, to: Date, readAge = false) {
  if (events.some(event => !Number.isFinite(event.value))) throw new XpAnalysisError('non-finite-values')
  // The click-goal delta supersedes whole-phase attribution for mid-test adds.
  // Retain pre-period events for CUPED above; exclude them from the outcome.
  const outcomeEvents = definition.source.startsWith('click:') && definition.addedAt
    ? events.filter(event => timestampMs(event.ts) >= timestampMs(definition.addedAt!)) : events
  const ages = new Map<string, { ts: number; unitAgeMs: number }>()
  const values = perUnitValues(units, outcomeEvents, {
    kind, windowHours, endedAt: to,
    onAttributed: readAge ? (event, ts) => {
      if (event.unitAgeMs === undefined) return
      const previous = ages.get(event.unitId)
      if (!previous || ts < previous.ts || (ts === previous.ts && event.unitAgeMs > previous.unitAgeMs)) {
        ages.set(event.unitId, { ts, unitAgeMs: event.unitAgeMs })
      }
    } : undefined,
  })
  return { values, ages }
}
