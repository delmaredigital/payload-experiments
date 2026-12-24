import { layerSlice } from '@delmaredigital/experiments-stats'
import type { Attributes } from '../types/contracts.js'
import type { Manifest, ManifestExperiment } from '../types/manifest.js'
import { isActive } from '../schedule/activeTime.js'
import { evaluateTargeting, type AttributeKeys } from './targeting.js'

export interface AssignmentUnit { visitorId?: string; userId?: string; sessionUnknown?: boolean }
export type CohortState = ReadonlyMap<string, boolean>
export type Eligibility = { kind: 'deferred' | 'ineligible' | 'cohort-ineligible' }
  | { kind: 'eligible'; unitId: string; inLayer: boolean; coverage: number }
type EligibilityOptions = { now: Date; sessionUnknown?: boolean; attributeKeys?: AttributeKeys }

export function isEntryActive(entry: ManifestExperiment, now: Date): boolean {
  if (entry.resumedAt && !(Date.parse(entry.resumedAt) <= now.getTime())) return false
  if (!entry.active) return true
  try { return isActive(entry.active, [], now) } catch { return false }
}

function eligibleUnit(experiment: ManifestExperiment, unit: AssignmentUnit, attributes: Attributes, opts: EligibilityOptions): string | false | undefined {
  if (!isEntryActive(experiment, opts.now)) return false
  const unitId = experiment.unitType === 'visitor' ? unit.visitorId : unit.userId
  if (!unitId) return experiment.unitType === 'user' ? undefined : false
  if ((opts.sessionUnknown ?? unit.sessionUnknown) && (experiment.cohorts?.length
    || experiment.targeting.some(rule => rule.attribute === 'loggedIn' || rule.attribute === 'staff'))) return undefined
  return evaluateTargeting(experiment.targeting, attributes, opts.attributeKeys) ? unitId : false
}

export function cohortKeysToResolve(manifest: Manifest, unit: AssignmentUnit, attributes: Attributes, opts: EligibilityOptions): string[] {
  let keys: Set<string> | undefined
  for (const entry of manifest.experiments) {
    if (!entry.cohorts?.length || (entry.status !== 'running' && entry.status !== 'decided')) continue
    if (!eligibleUnit(entry, unit, attributes, opts)) continue
    keys ??= new Set()
    for (const rule of entry.cohorts) keys.add(rule.key)
  }
  return keys ? [...keys].sort() : []
}

export function eligibility(experiment: ManifestExperiment, unit: AssignmentUnit, attributes: Attributes, opts: EligibilityOptions & { cohorts?: CohortState }): Eligibility {
  const unitId = eligibleUnit(experiment, unit, attributes, opts)
  if (!unitId) return { kind: unitId === undefined ? 'deferred' : 'ineligible' }
  if (experiment.cohorts?.some(rule => opts.cohorts?.get(rule.key) !== rule.include)) return { kind: 'cohort-ineligible' }
  return {
    kind: 'eligible', unitId,
    inLayer: !experiment.layer || experiment.layer.slices.includes(layerSlice(experiment.layer.slug, unitId)),
    coverage: experiment.layer ? 1 : experiment.coverage,
  }
}
