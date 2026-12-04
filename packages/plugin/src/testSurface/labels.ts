import type { ArmKey, ExperimentKind, Status } from '../types/contracts.js'
import type { VerdictCode } from '../types/snapshot.js'
import { ARM_LABELS } from '../labels/arms.js'

export { ARM_LABELS }
export const STATUS_LABELS = {
  draft: 'Draft', running: 'Running', stopped: 'Stopped', decided: 'Decided', archived: 'Archived',
  scheduled: 'Scheduled', paused: 'Paused',
} satisfies Record<Status | 'scheduled', string>
export type DisplayStatus = keyof typeof STATUS_LABELS
export function displayStatus({ status, startedAt }: { status: Status; startedAt?: string | null }, now = Date.now()): DisplayStatus {
  return status === 'running' && Date.parse(startedAt ?? '') > now ? 'scheduled' : status
}
export const PHASE_KIND_LABELS = { test: 'during the test', rollout: 'after shipping' } as const
export const KIND_LABELS = {
  block: 'Block on a page', page: 'Whole page', flag: 'Setting in code', code: 'Developer code',
} satisfies Record<ExperimentKind, string>
export const VERDICT_LABELS = {
  unavailable: 'Results unavailable',
  'data-problem': 'Check the data',
  'guardrail-failing': 'An important outcome got worse',
  collecting: 'Collecting results',
  'worse-none-better': 'No better option',
  winner: 'A winner',
  mixed: 'Mixed results',
  'keep-running': 'Keep running',
  'no-difference': 'No clear difference',
  'rollout-collecting': 'Collecting results after shipping',
  'rollout-readout': 'Results after shipping',
} satisfies Record<Exclude<VerdictCode, 'original-better'>, string>

export function armLabel(key: string, storedLabel?: string): string {
  return Object.hasOwn(ARM_LABELS, key) ? ARM_LABELS[key as ArmKey] : storedLabel ?? key
}
export function statusLabel(status: DisplayStatus): string { return STATUS_LABELS[status] }
export function phaseKindLabel(kind: 'test' | 'rollout'): string { return PHASE_KIND_LABELS[kind] }
export function verdictCodeLabel(code: VerdictCode, controlLabel = 'The control version'): string {
  return code === 'original-better' ? `${controlLabel} is better` : VERDICT_LABELS[code]
}
export function kindLabel(kind: ExperimentKind): string { return KIND_LABELS[kind] }
