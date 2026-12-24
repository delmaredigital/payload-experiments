import type { Arm, DocId, ExposurePolicy, ExperimentKind, TargetingRule, UnitType } from './contracts.js'
import type { ActiveSpec } from '../schedule/types.js'
export interface FlagDefault { winnerArm: string; params: Record<string, unknown>; experiment: DocId; decidedAt: string }
export interface Manifest {
  v: 1; revision: number; experiments: ManifestExperiment[]
  flagDefaults: Record<string, FlagDefault>
  archivedWinners: Record<string, string>
  archivedPages: Record<string, { slug: string; winnerPath: string }>
}
export interface ManifestExperiment {
  id: DocId; slug: string; kind: ExperimentKind; unitType: UnitType; status: 'running' | 'decided'
  phase: number; phaseKind: 'test' | 'rollout'; seed: string; flagPoint?: string
  coverage: number; arms: Array<Omit<Arm, 'label'>>; targeting: Array<TargetingRule & { type: 'string' | 'number' | 'boolean' }>
  cohorts?: Array<{ key: string; include: boolean; sourceClosedAt: string | null }>
  layer?: { slug: string; slices: number[] }
  active?: ActiveSpec
  /** Lower bound for requests validated after the most recent resume. */
  resumedAt?: string
  exposurePolicy: ExposurePolicy; winnerArm?: string; holdoutKey?: string; deferrable: boolean
}
